// The workflow strip above the Board. Its numbers come from home.ts, which also imports
// the Board; that circle is safe because neither calls the other while loading.
import { escapeHtml } from '../utils/html';
import { boardColumnColors } from '../utils/color';
import { onPanelResize } from '../utils/ui';
import { buildHomeStageSummary, buildHomeStalledRows } from './home';

// ===== BOARD: WORKFLOW STRIP =====
// The stacked-header band above the board itself. Groups BOARD_COLUMNS
// into contiguous runs sharing the same workflowItemId — an unassigned
// column never merges with an adjacent unassigned one (each keeps its
// own board name; only columns actually assigned to the SAME item merge
// into one span, per Karl's spec: "a workflow item with more than one
// board would stretch above both boards if they are next to each
// other"). Reuses home.ts's buildHomeStageSummary()'s counts and
// buildHomeStalledRows() rather than recomputing either. See
// renderBoardWorkflowStrip() for the position-measuring/rendering half.
function buildWorkflowStageData(): { firstColId: string; lastColId: string; label: string; color?: string | null; isItem: boolean; count: number; stalledCount: number }[] {
  const perColumnCounts: Record<string, number> = {};
  buildHomeStageSummary().forEach(function(s) { perColumnCounts[s.id] = s.count; });
  const stalledCountByCol: Record<string, number> = {};
  buildHomeStalledRows().forEach(function(row) {
    stalledCountByCol[row.card.column] = (stalledCountByCol[row.card.column] || 0) + 1;
  });

  const runs: { key: string; workflowItemId: string | null; colIds: string[] }[] = [];
  BOARD_COLUMNS.forEach(function(col) {
    const key = col.workflowItemId || ('__col__' + col.id);
    const prevRun = runs[runs.length - 1];
    if (prevRun && prevRun.key === key) prevRun.colIds.push(col.id);
    else runs.push({ key: key, workflowItemId: col.workflowItemId || null, colIds: [col.id] });
  });

  return runs.map(function(run) {
    const item = run.workflowItemId ? WORKFLOW_ITEMS.find(function(i) { return i.id === run.workflowItemId; }) : null;
    const firstCol = BOARD_COLUMNS.find(function(c) { return c.id === run.colIds[0]; });
    return {
      firstColId: run.colIds[0],
      lastColId: run.colIds[run.colIds.length - 1],
      label: item ? item.label : (firstCol ? firstCol.label : ''),
      color: item ? item.color : null,
      isItem: !!item,
      count: run.colIds.reduce(function(n, id) { return n + (perColumnCounts[id] || 0); }, 0),
      stalledCount: run.colIds.reduce(function(n, id) { return n + (stalledCountByCol[id] || 0); }, 0)
    };
  });
}

// Measures each group's real left/right edge against the actual rendered
// .board-column elements — not computed from fixed widths, so it stays
// correct whether desktop (245px columns) or mobile (calc(100vw-48px))
// — then draws each group as a lane: a tab in the strip above the
// columns plus a fading tint behind them (#boardWfLanes; see the BOARD
// WORKFLOW LANES CSS). Each lane reaches halfway into the gap on either
// side, so neighbouring lanes meet edge to edge. Called from renderBoard()
// so it always reflects the same data/column positions currently on screen.
// A board not assigned to any workflow item gets a grey tab of its own
// but no lane behind it, so a Board without workflow items isn't washed
// grey from top to bottom.
const WF_UNASSIGNED = { base: '#8590a2', bg: '#dcdfe4', ink: '#172b4d' };

export function renderBoardWorkflowStrip(): void {
  const wrapper = document.getElementById('boardWrapper');
  const track = document.getElementById('wfTrack');
  const laneTrack = document.getElementById('wfLaneTrack');
  if (!wrapper || !track || !laneTrack) return;
  const wrapperRect = wrapper.getBoundingClientRect();
  const strip = document.getElementById('boardWorkflowStrip');
  const lanes = document.getElementById('boardWfLanes');
  if (strip && lanes) lanes.style.top = strip.offsetHeight + 'px';
  // Half of the real gap between columns (the wrapper's flex gap).
  const halfGap = (parseFloat(getComputedStyle(wrapper).columnGap) || 16) / 2;

  const measured = buildWorkflowStageData().map(function(g) {
    const firstEl = wrapper.querySelector('.board-column[data-column="' + g.firstColId + '"]');
    const lastEl = wrapper.querySelector('.board-column[data-column="' + g.lastColId + '"]');
    if (!firstEl || !lastEl) return null;
    const left = firstEl.getBoundingClientRect().left - wrapperRect.left + wrapper.scrollLeft;
    const right = lastEl.getBoundingClientRect().right - wrapperRect.left + wrapper.scrollLeft;
    return Object.assign({}, g, { left: left, right: right });
  }).filter(Boolean) as ({ firstColId: string; lastColId: string; label: string; color?: string | null; isItem: boolean; count: number; stalledCount: number; left: number; right: number })[];

  let segmentsHtml = '';
  let lanesHtml = '';
  measured.forEach(function(g) {
    const isUnassigned = !g.isItem;
    let colors = WF_UNASSIGNED;
    if (g.color) {
      const cc = boardColumnColors(g.color);
      colors = { base: g.color, bg: cc.background, ink: cc.title };
    }
    const vars = '--wf-base:' + colors.base + ';--wf-bg:' + colors.bg + ';--wf-ink:' + colors.ink + ';';
    const box = 'left:' + (g.left - halfGap) + 'px; width:' + (g.right - g.left + 2 * halfGap) + 'px;';
    const stalledHtml = g.stalledCount ? '<span class="wf-stalled">⚠ ' + g.stalledCount + '</span>' : '';
    const labelRow = '<div class="wf-seg-label">' + escapeHtml(g.label) +
      (isUnassigned ? '' : '<span class="wf-count">' + g.count + '</span>') +
      stalledHtml +
    '</div>';
    const title = g.count + ' job' + (g.count === 1 ? '' : 's') + ' in ' + g.label + (g.stalledCount ? ', ' + g.stalledCount + ' stalled' : '');
    segmentsHtml += '<div class="wf-seg' + (isUnassigned ? ' unassigned' : '') + '" style="' + box + vars + '" tabindex="0" role="button" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.click();}" onclick="scrollToBoardColumn(\'' + g.firstColId + '\')" title="' + escapeHtml(title) + '">' + labelRow + '</div>';
    if (!isUnassigned) lanesHtml += '<div class="wf-lane" style="' + box + vars + '"></div>';
  });

  track.innerHTML = segmentsHtml;
  laneTrack.innerHTML = lanesHtml;

  // Keeps the band locked to the board's own horizontal scroll — same
  // mechanism the Gantt's date header uses (src/views/gantt-scroll.ts's
  // setHeaderScroll()), not a second independent scrollbar that could
  // drift out of alignment. Property assignment, not addEventListener,
  // so re-running this on every renderBoard() doesn't stack up duplicate
  // listeners the way repeated addEventListener calls would.
  const syncScroll = function() {
    const t = 'translateX(-' + (wrapper as HTMLElement).scrollLeft + 'px)';
    (track as HTMLElement).style.transform = t;
    (laneTrack as HTMLElement).style.transform = t;
  };
  (wrapper as HTMLElement).onscroll = syncScroll;
  syncScroll();
}

export function scrollToBoardColumn(colId: string): void {
  const el = document.querySelector('.board-column[data-column="' + colId + '"]');
  if (el && (el as HTMLElement).scrollIntoView) (el as HTMLElement).scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}

// Recomputes on resize (e.g. rotating a tablet, resizing the window)
// since the band's segment positions are measured in real pixels, not
// derived from a fixed formula — only while Board is actually the
// visible tab, to avoid needless work on every other view. A top-level
// call, run once when this module loads (see onPanelResize()'s own
// comment in src/utils/ui.ts).
onPanelResize('panel-board', renderBoardWorkflowStrip, 0);

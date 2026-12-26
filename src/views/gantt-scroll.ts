// Moving around the Gantt: jump to today, drag the empty canvas, and keep the date
// header and left panel in step with the timeline.
import { getDaysDiff } from '../utils/date';
import { updateGanttPinnedNames } from './gantt-pinned-names';
import { showToast } from '../utils/ui';
import { computeDateRange } from './gantt-dates';
import { handleGanttTouchStart, handleGanttTouchMove, handleGanttTouchEnd, handleGanttWheelZoom } from './gantt-zoom';
import { setupGanttColumnResize } from './gantt-column-resize';

// Only the newest of several quick redraws restores the position. Otherwise the
// first one jumps to today and the next puts back the 0 it read before that.
let scrollRestore = 0;

export function restoreScrollPosition(savedScrollTop: number, savedScrollLeft: number): void {
  cancelAnimationFrame(scrollRestore);
  scrollRestore = requestAnimationFrame(() => {
    const tb = document.getElementById('timelineBody');
    // renderAll() calls renderGantt() unconditionally on load/refresh even
    // when Home (or any other tab) is what's actually showing — Gantt's
    // own panel is display:none then, so tb.clientWidth is 0 and
    // scrollToToday() below would silently compute against zero width and
    // effectively no-op. Only consume ganttFirstRender once the panel is
    // genuinely visible, so the real first scroll-to-today happens the
    // first time a user actually switches to the Gantt tab, not whenever
    // it happens to render invisibly first.
    if (ganttFirstRender && tb && tb.clientWidth > 0) {
      ganttFirstRender = false;
      tb.scrollTop = savedScrollTop;
      scrollToToday();
      setHeaderScroll(tb.scrollLeft);
    } else {
      if (tb) tb.scrollLeft = savedScrollLeft;
      setHeaderScroll(savedScrollLeft);
      if (tb) tb.scrollTop = savedScrollTop;
    }
    setupScrollSync();
  });
}

export function scrollToToday(): void {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  computeDateRange();
  const todayIdx = getDaysDiff(startDate, today);
  const timelineBody = document.getElementById('timelineBody')!;

  if (todayIdx < 0 || todayIdx >= getDaysDiff(startDate, endDate) + 1) {
    showToast('Today is outside the project date range', 'info');
    return;
  }

  const targetLeft = Math.max(0, todayIdx * dayWidth - timelineBody.clientWidth / 2 + dayWidth / 2);
  timelineBody.scrollLeft = targetLeft;
}

// ===== GANTT: CLICK-AND-DRAG PAN =====
// "Grab the empty canvas and drag" — a second way to scroll #timelineBody
// besides its native scrollbar/wheel/pinch, same hand-tool gesture as Miro/
// Google Maps. Only ever starts from genuinely empty grid background: any
// mousedown whose real target (e.target, which bubbling never changes) is
// inside a bar/tick/segment/resize-handle/collapsible-tag is left alone so
// it can run ITS OWN drag (move/resize/fold-toggle) instead — see
// GANTT_PAN_BLOCK_SELECTOR. A .job-span-bar's own invisible hit-target div
// already covers its whole condensed row for the move-drag in gantt-drag.ts, so on a
// condensed row this naturally only engages outside that job's own date
// range; on a Tasks-view row it's the day-gaps between individual task bars.
interface GanttPanState {
  startX: number;
  startY: number;
  startScrollLeft: number;
  startScrollTop: number;
  // Distinguishes a real pan from a plain click that never moved — same
  // "was this actually dragged" gate startBarMove()'s own `moved`/
  // `dataset.dragged` pair uses, just simpler here since nothing under a
  // pan gesture needs to tell a click from a drag afterward (empty
  // background has no click handler of its own to suppress).
  moved: boolean;
}

let ganttPanState: GanttPanState | null = null;

const GANTT_PAN_BLOCK_SELECTOR = '.task-bar, .job-span-task-tick, .job-span-task-solid, .task-bar-resize-handle, .task-bar-job-tag.collapsible, .job-span-due-marker';

// Pixels of slop before a mousedown-that-moved counts as a pan — small
// mouse jitter on what the user meant as a plain click on empty background
// shouldn't scroll the chart out from under them.
const GANTT_PAN_THRESHOLD_PX = 4;

function startGanttPan(e: MouseEvent): void {
  if (e.button !== 0) return;
  if ((e.target as HTMLElement).closest(GANTT_PAN_BLOCK_SELECTOR)) return;
  const timelineBody = document.getElementById('timelineBody');
  if (!timelineBody) return;
  ganttPanState = {
    startX: e.clientX, startY: e.clientY,
    startScrollLeft: timelineBody.scrollLeft, startScrollTop: timelineBody.scrollTop,
    moved: false,
  };
  document.addEventListener('mousemove', onGanttPanMove);
  document.addEventListener('mouseup', onGanttPanEnd);
}

function onGanttPanMove(e: MouseEvent): void {
  if (!ganttPanState) return;
  const dx = e.clientX - ganttPanState.startX;
  const dy = e.clientY - ganttPanState.startY;
  if (!ganttPanState.moved) {
    if (Math.abs(dx) < GANTT_PAN_THRESHOLD_PX && Math.abs(dy) < GANTT_PAN_THRESHOLD_PX) return;
    ganttPanState.moved = true;
    document.body.classList.add('gantt-panning');
  }
  e.preventDefault();
  const timelineBody = document.getElementById('timelineBody');
  if (!timelineBody) return;
  timelineBody.scrollLeft = ganttPanState.startScrollLeft - dx;
  timelineBody.scrollTop = ganttPanState.startScrollTop - dy;
}

function onGanttPanEnd(): void {
  document.body.classList.remove('gantt-panning');
  ganttPanState = null;
  document.removeEventListener('mousemove', onGanttPanMove);
  document.removeEventListener('mouseup', onGanttPanEnd);
}

// ===== GANTT: HEADER/BODY SCROLL SYNC =====
let isSyncingScroll = false;

// The single place that positions the date header horizontally — always
// via transform, never timelineHeaderWrap.scrollLeft (see the comment on
// .timeline-header). #timelineBody's own scrollLeft is the one source of
// truth for "how far scrolled right now."
export function setHeaderScroll(px: number): void {
  const header = document.getElementById('timelineHeader');
  if (header) header.style.transform = 'translateX(-' + px + 'px)';
  updateGanttTodayMark(px);
  updateGanttPinnedNames(px);
}

// The red "Today" tag in the date header: hidden while today's column is
// on screen, otherwise pinned to the edge today went off, with an arrow
// pointing that way. Clicking it (wired in static-event-wiring.ts) jumps
// back. Runs from setHeaderScroll(), so on every scroll and zoom.
function updateGanttTodayMark(scrollLeft?: number): void {
  const mark = document.getElementById('ganttTodayMark');
  const body = document.getElementById('timelineBody');
  if (!mark || !body || !startDate) return;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const idx = getDaysDiff(startDate, today);
  const inRange = idx >= 0 && (!endDate || idx <= getDaysDiff(startDate, endDate));
  const left = scrollLeft !== undefined ? scrollLeft : body.scrollLeft;
  const x = idx * dayWidth + dayWidth / 2;
  const side = !inRange ? null : x < left ? 'left' : x > left + body.clientWidth ? 'right' : null;
  mark.hidden = !side;
  if (!side) return;
  mark.classList.toggle('left', side === 'left');
  mark.classList.toggle('right', side === 'right');
  const weekday = today.toLocaleDateString('en-US', { weekday: 'short' });
  const label = 'Today · ' + weekday + ' ' + today.getDate();
  mark.textContent = side === 'left' ? '‹ ' + label : label + ' ›';
  mark.setAttribute('aria-label', 'Jump to today, ' + (side === 'left' ? 'earlier' : 'later') + ' in the chart');
}

// Called from home.ts (whenever the Home dashboard's expanded Gantt
// widget switches to this tab) and from src/app/boot.ts's init(), in
// addition to renderGantt()/scrollToToday() — re-wiring
// on every call is deliberate (see below), so any of those callers is
// safe even if scroll sync is already set up.
export function setupScrollSync(): void {
  const timelineBody = document.getElementById('timelineBody');
  const leftBody = document.getElementById('leftBody');

  if (!timelineBody || !leftBody) return;

  timelineBody.onscroll = function() {
    if (isSyncingScroll) return;
    isSyncingScroll = true;
    setHeaderScroll(timelineBody.scrollLeft);
    leftBody.scrollTop = timelineBody.scrollTop;
    isSyncingScroll = false;
  };

  leftBody.onscroll = function() {
    if (isSyncingScroll) return;
    isSyncingScroll = true;
    timelineBody.scrollTop = leftBody.scrollTop;
    isSyncingScroll = false;
  };

  // Pinch-to-zoom — bound on .gantt-panels-row (the date header row is a
  // SIBLING of timelineBody, not a descendant of it — see the
  // "right-panel" markup — so a pinch starting with either finger over
  // the header would never reach a listener scoped to timelineBody alone)
  // rather than just timelineBody itself, even though the zoom math
  // inside still targets timelineBody specifically (its own
  // getBoundingClientRect()/scrollLeft — touch clientX/Y are
  // viewport-relative regardless of which element the listener sits on,
  // so this doesn't need to change). Re-wired here since renderGantt()
  // rebuilds timelineBody's contents (though not the panels-row itself)
  // on every call; property assignment rather than addEventListener so
  // re-running this never stacks up duplicate listeners the way repeated
  // addEventListener calls would.
  const panelsRow = document.querySelector('.gantt-panels-row') as HTMLElement | null;
  if (panelsRow) {
    panelsRow.ontouchstart = handleGanttTouchStart;
    panelsRow.ontouchmove = handleGanttTouchMove;
    panelsRow.ontouchend = handleGanttTouchEnd;
  }
  timelineBody.onwheel = handleGanttWheelZoom;
  timelineBody.onmousedown = startGanttPan;
  setupGanttColumnResize();
}

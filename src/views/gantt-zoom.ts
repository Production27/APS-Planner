// Zooming the Gantt: pinch, wheel and the zoom buttons. Never changes a task.
import { getDaysDiff } from '../utils/date';
import { computeDateRange } from './gantt-dates';
import { setHeaderScroll } from './gantt-scroll';
import { renderGantt } from './gantt';

// ===== GANTT PINCH-TO-ZOOM =====
// Phones and trackpads; the zoom pill's buttons (#ganttZoomInBtn etc.)
// are the tap/click alternative on every device. Two input paths
// land here: real multi-touch (phones/tablets —
// handleGanttTouchStart/Move/End below) and the wheel event a trackpad's
// pinch gesture synthesizes with ctrlKey set on both macOS and Windows
// precision touchpads (handleGanttWheelZoom), so a laptop trackpad pinch
// works the same way without an actual touchscreen — this one desktop
// input path stays even though the buttons came back, since a trackpad
// pinch is a strictly nicer way to zoom than clicking + repeatedly.
//
// The touch path deliberately does NOT call renderGantt() on every
// touchmove the way the first version of this did. A touch's move/end
// events are dispatched to whatever element was actually under the
// finger at touchstart (commonly a specific bar/cell inside
// #timelineGrid, not the container the listener is bound to) — the FIRST
// renderGantt() rebuilds that element's innerHTML and detaches the
// original node the browser is tracking the gesture against, and most
// mobile browsers simply stop delivering further touchmove/touchend for
// a touch once its original target is gone. In testing that showed up as
// "pinch does nothing": the very first frame silently broke the rest of
// the gesture. Fixed by keeping touchmove purely visual — a CSS
// scaleX() preview on #timelineGrid, which repaints without touching the
// DOM tree at all — and only running the real renderGantt() once, at
// touchend, after the gesture (and its original touch targets) is done
// mattering.
const GANTT_ZOOM_MIN = 14, GANTT_ZOOM_MAX = 80;

let ganttPinchStartDist: number | null = null;

let ganttPinchStartDayWidth: number | null = null;

let ganttPinchAnchorX: number | null = null;

let ganttPinchScale = 1;

let ganttZoomRafPending = false;

let ganttZoomPendingWidth: number | null = null;

let ganttZoomAnchorX: number | null = null;

function ganttTouchDist(touches: { clientX: number; clientY: number }[] | TouchList): number {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
}

// Shared commit path for both input methods: clamp, bail if it's a no-op,
// otherwise re-render at the new width and correct scrollLeft so whatever
// day was under the anchor point lands back under that same screen point
// instead of the zoom recentering on the timeline's left edge.
function setGanttDayWidthAnchored(newDayWidth: number, anchorClientX: number): void {
  const clamped = Math.max(GANTT_ZOOM_MIN, Math.min(GANTT_ZOOM_MAX, Math.round(newDayWidth)));
  if (clamped === dayWidth) return;
  const timelineBody = document.getElementById('timelineBody')!;
  const anchorOffset = anchorClientX - timelineBody.getBoundingClientRect().left;
  const dayPos = (timelineBody.scrollLeft + anchorOffset) / dayWidth;
  dayWidth = clamped;
  renderGantt();
  // renderGantt() ends by calling restoreScrollPosition(), which restores
  // the PRE-zoom scrollLeft but only on the next animation frame (see its
  // own comment) — asserting the anchored scrollLeft synchronously here
  // would just get clobbered a frame later, snapping back to the old
  // position (visibly "zooming toward the left edge" on a single click,
  // since there's no follow-up frame to mask it the way a continuous
  // wheel/pinch gesture's rapid re-zooms do). Scheduling this in its own
  // rAF — registered after renderGantt()'s already-pending one — runs it
  // afterward instead, so this is the value that actually sticks.
  requestAnimationFrame(function () {
    const newScrollLeft = dayPos * dayWidth - anchorOffset;
    timelineBody.scrollLeft = newScrollLeft;
    setHeaderScroll(newScrollLeft);
  });
}

// Wheel/trackpad path only — a wheel event has no persistent "original
// target" the way a touch sequence does (each tick just hits whatever's
// currently under the cursor), so re-rendering mid-gesture here doesn't
// have the touch path's problem. Still coalesced to at most one
// renderGantt() per animation frame purely for perf, since a trackpad
// can fire wheel ticks much faster than this chart can usefully re-render.
function requestGanttZoom(newDayWidth: number, anchorClientX: number): void {
  ganttZoomPendingWidth = newDayWidth;
  ganttZoomAnchorX = anchorClientX;
  if (ganttZoomRafPending) return;
  ganttZoomRafPending = true;
  requestAnimationFrame(function () {
    ganttZoomRafPending = false;
    setGanttDayWidthAnchored(ganttZoomPendingWidth!, ganttZoomAnchorX!);
  });
}

export function handleGanttTouchStart(e: TouchEvent): void {
  if (e.touches.length === 2) {
    ganttPinchStartDist = ganttTouchDist(e.touches);
    ganttPinchStartDayWidth = dayWidth;
    ganttPinchAnchorX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    ganttPinchScale = 1;
    const grid = document.getElementById('timelineGrid');
    if (grid) {
      grid.style.transformOrigin = (ganttPinchAnchorX - grid.getBoundingClientRect().left) + 'px 0';
    }
  }
}

export function handleGanttTouchMove(e: TouchEvent): void {
  if (e.touches.length !== 2 || ganttPinchStartDist == null || ganttPinchStartDayWidth == null) return;
  e.preventDefault();
  const rawScale = ganttTouchDist(e.touches) / ganttPinchStartDist;
  // Clamp the SCALE (not dayWidth, which doesn't change until touchend)
  // so the live preview can't stretch past what touchend would actually
  // commit to.
  ganttPinchScale = Math.max(GANTT_ZOOM_MIN / ganttPinchStartDayWidth, Math.min(GANTT_ZOOM_MAX / ganttPinchStartDayWidth, rawScale));
  const grid = document.getElementById('timelineGrid');
  if (grid) grid.style.transform = 'scaleX(' + ganttPinchScale + ')';
}

export function handleGanttTouchEnd(e: TouchEvent): void {
  if (e.touches.length >= 2 || ganttPinchStartDist == null || ganttPinchStartDayWidth == null) return;
  const grid = document.getElementById('timelineGrid');
  if (grid) { grid.style.transform = ''; grid.style.transformOrigin = ''; }
  setGanttDayWidthAnchored(ganttPinchStartDayWidth * ganttPinchScale, ganttPinchAnchorX!);
  ganttPinchStartDist = null;
  ganttPinchStartDayWidth = null;
}

// ctrlKey is how both macOS and Windows report a trackpad pinch as a
// wheel event — a plain scroll wheel/two-finger-pan never sets it, so
// this leaves ordinary wheel scrolling of the timeline completely alone.
export function handleGanttWheelZoom(e: WheelEvent): void {
  if (!e.ctrlKey) return;
  e.preventDefault();
  requestGanttZoom(dayWidth * Math.exp(-e.deltaY * 0.01), e.clientX);
}

// The zoom pill's buttons (see .gantt-zoom-pill) — anchored on the
// visible timeline viewport's own horizontal center (there's no cursor
// position to anchor on the way the wheel/pinch paths have one), reusing
// the same setGanttDayWidthAnchored() commit path so the day currently in
// the middle of the screen stays there instead of the zoom appearing to
// pull everything toward the left edge.
function zoomGanttCentered(newDayWidth: number): void {
  const timelineBody = document.getElementById('timelineBody')!;
  const rect = timelineBody.getBoundingClientRect();
  setGanttDayWidthAnchored(newDayWidth, rect.left + rect.width / 2);
}

export function zoomIn(): void { zoomGanttCentered(dayWidth + 6); }

export function zoomOut(): void { zoomGanttCentered(dayWidth - 6); }

export function resetZoom(): void { zoomGanttCentered(34); }

export function fitToView(): void {
  const containerWidth = document.getElementById('timelineBody')!.clientWidth - 20;
  computeDateRange();
  const totalDays = getDaysDiff(startDate, endDate) + 1;
  const fitted = Math.max(Math.floor(containerWidth / totalDays), 14);
  zoomGanttCentered(fitted);
}

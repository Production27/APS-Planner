// Home dashboard: core tab-switching/navigation (getActiveTab/
// switchTabMorphed/homeWidgetGoTo/clearHomeTabMorphNames/switchTab/
// toggleJobRail/setMobileView — genuinely app-shell infrastructure,
// since switchTab() is what every other view's tab button ultimately
// calls, living here because Home is the hub every "morph" transition
// grows out of or shrinks back into), widget expand/collapse mechanics
// (HOME_EXPAND_WIDGET_ID/HOME_REFLOW_TRACK/applyHomeReflowTracks/
// toggleHomeWidgetExpand, plus the window resize listener that keeps the
// grid's reflow in sync), the widget DATA builders (pure functions,
// jobs/cards in and row arrays out, with no rendering —
// buildHomeOverdueRows/buildHomeStalledRows/buildHomeStageSummary/
// buildHomeTodayScheduleRows/buildHomeUpcomingScheduleRows/
// buildHomeGanttUnclosedRows), the widget RENDERERS plus the
// dismissible-alert system (renderHomeGreeting/
// renderHomeChecklistWidget(+Expanded)/getDismissedHomeWidgetAlerts/
// isHomeWidgetAlertDismissed/dismissHomeWidgetAlert/
// renderHomeWidgetAlert/renderHomeOverdueWidget/
// renderHomeCalendarExpanded(+MiniMonth)/renderHomeWorkflowMiniBoard/
// renderHomeWorkflowExpandedBoard/renderHomeTodayScheduleWidget), the
// Home Job Chat widget (buildHomeJobChatFeed/
// renderHomeJobChatComposeOptions/buildHomeJobChatItemProps/
// renderHomeJobChat/postHomeJobChatComment/toggleHomeReplyBox/
// addHomeJobReply/handleHomeReplyKey), and renderHomeDashboard() itself,
// the dispatcher tying every widget together.
//
// homeExpandedWidgetId and DEFAULT_STALLED_AFTER_DAYS stay `var`s in
// index.html rather than moving here: esbuild bundles every source file
// into ONE shared IIFE scope, so a `var` moved into a .ts module would
// become private to that module's own closure inside the bundle, not a
// real `window` property other bundled files could still see — unlike a
// genuinely object-typed global (a Map, an array), reassigning a bare
// string/null/number primitive needs the real declaration to stay
// wherever every reader/writer can see it as an actual global.
// src/views/board.ts reads homeExpandedWidgetId directly (it re-renders
// the workflow mini-board when it's the one expanded) and its bundled
// setColumnStalledThreshold() reads DEFAULT_STALLED_AFTER_DAYS directly;
// both are declared ambient below and must stay structurally identical
// to board.ts's own matching declarations.
//
// Several functions here reuse Calendar's own privately-typed shapes
// (CalJob/CalRow/CalSeg, none exported) to lay out real job/event bars;
// rather than exporting those types just for this one cross-file reuse,
// the objects built here to feed buildCalBarHtml()/buildCalendarJobRows()
// are typed `any` at the boundary. `job.comments` is similarly typed
// loosely (`any[]`) rather than adding a real Comment interface to
// core/types.ts just for the Job Chat widget.
//
// buildMyChecklistRows is a real import from checklist.ts (no
// circularity: checklist.ts doesn't import from home.ts).
import type { BoardCard, BoardColumn, Job, WorkflowItem } from '../core/types';
import { findJob, getJobPhases, getPhaseSubUnits } from '../core/models';
import { renderJobListIfStale } from './job-list';
import { showBunkOrganizer } from '../app/bunk-organizer';
import { showBuilt } from '../app/built';
import { showCutToday, showCutSaws } from '../app/cut-today';
import { showDesignToday } from '../app/design-today';
import { showPanelDeliver } from '../app/panel-lists';
import { showPanelToday } from '../app/panel-today';
import { syncAreaToTab, pageName } from '../app/areas';
import { drawHomeAreas, reloadHomeAreas } from '../app/home-areas';
import { escapeHtml } from '../utils/html';
import { toIsoDate, getDaysDiff, formatDate } from '../utils/date';
import { tintedTextColor, ganttPastel, ganttPastelHex, softChip, boardColumnColors } from '../utils/color';
import { renderGantt, setupScrollSync, isPhaseFinishedOnBoard } from './gantt';
import { onPanelResize } from '../utils/ui';
import { getStoredDisplayName } from '../auth/session';
import {
  renderCalendar, initCalendarDragHandlers, buildCalBarHtml, flattenCalendarEventsForRange,
  isCalendarEventTaskId, parseCalendarEventTaskId, openEditCalendarEvent, calendarOpenJob,
} from './calendar';
import { renderBoard, isCardFromArchivedJob, isCardVisibleToMe, buildCardEl, buildWorkflowStageData, scrollToBoardColumn } from './board';
import { renderMyChecklist, buildMyChecklistRows, toggleMyChecklistItemDone, openMyChecklistItem } from './checklist';
import { sendPresenceUpdate } from '../sync/presence';
import { formatCommentWhen, postJobComment, postJobReply, deleteJobComment, deleteJobReply } from './job-comments';
import { renderJobCommentFeedInto, type JobChatItemProps, type JobChatReply } from './job-comment-item';
import { renderHomeChecklistWidgetInto, type HomeChecklistRowProps } from './home-checklist';
import { renderHomeOverdueWidgetInto, type HomeCalMiniMonthCellProps, type HomeCalExpandedCellProps, type HomeCalExpandedBarProps } from './home-calendar';
import { type HomeAlertProps } from './home-widget-alert';
import { renderHomeStageAlertInto, renderWsmBarsInto, renderWsmBracketInto, type HomeWsmBarProps, type HomeWsmBracketSegmentProps } from './home-board-mini';
import { renderHomeTodayWidgetInto, type HomeMiniGanttDayProps, type HomeMiniGanttRowProps } from './home-gantt-mini';
import { renderHomeBoardColumnsInto, type HomeBoardColumnProps } from './home-board-expanded';
import { renderReports } from './reports';
import { realTasks, validDate } from '../app/export';

// Ambient globals this file shares verbatim with other src/ files
// (BOARD_COLUMNS, jobs, activeProjectId, applyPermissionGating(), etc.)
// are declared once in src/shared-globals.d.ts, not repeated here.
declare global {
  function cancelEdit(): void;
  // getVisibleJobs/buildCalendarJobRows/jumpToLinkedJobReference are
  // declared here (rather than in shared-globals.d.ts) with loose `any`
  // shapes, used to lay out real job/event bars the same way the real
  // Calendar tab does — src/views/calendar.ts declares the same
  // index.html functions with its own stricter CalJob/CalRow types.
  // TypeScript allows an ambient `function` (unlike `var`) to be
  // re-declared with a different signature per file.
  function getVisibleJobs(): any[];
  function buildCalendarJobRows(jobsArr: any[]): any[];
  function jumpToLinkedJobReference(job: any): void;
  function editJob(jobId: string, phaseId?: string | null, subPhaseId?: string | null): void;
}

// Which Home widget represents each tab — Home widget headers (icon +
// title) jump to their tab via homeWidgetGoTo() below; this is the same
// 4 pairings, centralized so switchTabMorphed() can look up the widget
// to grow from / shrink back into for either direction of a Home <-> tab
// switch. Job Chat has no corresponding tab, so it's not here.
const HOME_WIDGET_FOR_TAB: Record<string, string> = {
  checklist: 'homeWidgetChecklist',
  calendar: 'homeWidgetCalendar',
  board: 'homeWidgetWorkflow',
  gantt: 'homeWidgetToday'
};

// Reads whichever tab is currently showing straight off the DOM (the one
// source of truth switchTab() itself already maintains via
// .tab-panel.active) instead of tracking a second copy of that state.
function getActiveTab(): string {
  const active = document.querySelector('.tab-panel.active');
  return active ? active.id.replace('panel-', '') : 'home';
}

// Only one shared-element morph is ever in flight at a time, so a single
// hardcoded name is enough — but it still has to be actively cleared
// after every transition (see switchTabMorphed()), not just left on
// whatever last carried it: two elements can never carry the same
// view-transition-name at once, and a stale name left over from the
// previous switch would silently break the NEXT one instead of this one.
const HOME_TAB_MORPH_NAME = 'aps-home-tab-morph';
function clearHomeTabMorphNames(): void {
  document.querySelectorAll('.home-widget, .tab-panel').forEach(function (el) {
    if ((el as HTMLElement).style.viewTransitionName === HOME_TAB_MORPH_NAME) (el as HTMLElement).style.viewTransitionName = '';
  });
}

// Home widget headers (icon + title) and the sidebar's own rail tabs both
// route through this now (see their onclick markup) — switchTab() itself
// still does the actual panel swap, this just wraps it in the
// shared-element morph when the switch is Home <-> a tab: the
// transitioning element visibly grows out of (or shrinks back into)
// whichever widget represents that tab, using the View Transitions API
// (::view-transition-group(aps-home-tab-morph) above handles the timing;
// the browser interpolates the actual geometry on its own). Clicking the
// tab you're already ON acts as "go home" instead of a no-op — this is
// the ONLY way back to Home now (there's no dedicated Home button/rail-
// tab — Karl's own call: "turn off the tab you're in"). Switching
// directly between two non-Home tabs (Gantt -> Board, say) stays a
// plain, instant switchTab() — there's no widget to morph from/to when
// neither side is Home. Falls
// back to a plain switchTab() on a browser without the View Transitions
// API (Firefox, older Safari) — same end state either way, just no
// animation.
function switchTabMorphed(targetTab: string): void {
  const fromTab = getActiveTab();
  if (fromTab === targetTab) {
    if (targetTab !== 'home') switchTabMorphed('home');
    return;
  }

  const heroTab = fromTab === 'home' ? targetTab : (targetTab === 'home' ? fromTab : null);
  const heroWidgetId = heroTab ? HOME_WIDGET_FOR_TAB[heroTab] : null;
  const widgetEl = heroWidgetId ? document.getElementById(heroWidgetId) : null;

  // Reduced motion (A5): skip the morph and just switch.
  if (!widgetEl || !(document as any).startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    switchTab(targetTab);
    return;
  }

  clearHomeTabMorphNames();
  const oldHeroEl = fromTab === 'home' ? widgetEl : document.getElementById('panel-' + fromTab);
  if (oldHeroEl) oldHeroEl.style.viewTransitionName = HOME_TAB_MORPH_NAME;

  const transition = (document as any).startViewTransition(function () {
    switchTab(targetTab);
    // Move the name off the old hero onto the new one — both still
    // within this same synchronous callback, so by the time it returns
    // (and the API captures the "new" state) only the new hero carries
    // it, never both at once.
    if (oldHeroEl) oldHeroEl.style.viewTransitionName = '';
    const newHeroEl = targetTab === 'home' ? widgetEl : document.getElementById('panel-' + targetTab);
    if (newHeroEl) newHeroEl.style.viewTransitionName = HOME_TAB_MORPH_NAME;
  });
  transition.finished.then(clearHomeTabMorphNames).catch(function () {});
}

// Home widget headers (icon + title) jump to that widget's corresponding
// tab — see homeWidgetGoTo() call sites in #panel-home's markup.
function homeWidgetGoTo(tab: string): void {
  switchTabMorphed(tab);
}

function switchTab(tab: string): void {
  // Switching to a different view closes the job drawer if it's open —
  // cancelEdit() also flushes any debounced edit first, same safety net
  // switchTab() always had. Harmless no-op if nothing was open.
  cancelEdit();
  document.querySelectorAll('#appNavNotch .nav-tab').forEach((b) => { b.classList.remove('active'); b.removeAttribute('aria-current'); });
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  const tabBtn = document.getElementById('tab-' + tab);
  if (tabBtn) { tabBtn.classList.add('active'); tabBtn.setAttribute('aria-current', 'page'); }
  // The page name in the top bar is the tab's own name (its tooltip), with its area in front for an
  // APS area's page ("Cut · Today", src/app/areas.ts pageName()).
  const pageTitle = document.getElementById('appNavPage');
  if (pageTitle && tabBtn) pageTitle.textContent = pageName(tab, tabBtn.title);
  const panel = document.getElementById('panel-' + tab);
  if (!panel) { switchTab('home'); return; }   // a page that is no longer there
  panel.classList.add('active');
  if (tab === 'home') { renderHomeDashboard(); reloadHomeAreas(); }
  else if (tab === 'gantt') { setTimeout(() => { renderGantt(); setupScrollSync(); }, 50); }
  else if (tab === 'board') { renderBoard(); }
  else if (tab === 'calendar') { renderCalendar(); setTimeout(initCalendarDragHandlers, 100); }
  else if (tab === 'checklist') { renderMyChecklist(); }
  else if (tab === 'reports') { renderReports(); }
  else if (tab === 'bunks') { void showBunkOrganizer(); }
  else if (tab === 'built') { void showBuilt(); }
  else if (tab === 'ptoday') { void showPanelToday(); }
  else if (tab === 'dtoday') { showDesignToday(); }
  else if (tab === 'pdeliver') { showPanelDeliver(); }
  else if (tab === 'ctoday') { void showCutToday(); }
  else if (tab === 'csaws') { void showCutSaws(); }
  syncAreaToTab(tab);
  sendPresenceUpdate();
}

// The sidebar defaults to closed (a narrow icon rail, Jobs search/list
// hidden — see the body:not(.job-rail-open) CSS rules) on every view now,
// not just Home. #jobRailToggleBtn (the navbar's ☰) is the
// one manual override, independent of which tab is active (switching
// tabs while it's open leaves it open, same as any persistent panel
// toggle; it isn't a .rail-tab, so switchTab()'s active-class sweep
// never touches it).
function toggleJobRail(): void {
  // Opening/closing the rail changes the room Home's grid has, but that
  // grid's columns are fixed px (see applyHomeReflowTracks()) and no window
  // resize fires. Left alone, a Home render while the rail was open (e.g.
  // closing a job) pinned the columns to the narrow width, and closing the
  // rail then left the dashboard short on the right until something else
  // re-rendered it. Same approach as toggleActivitySidebar(): work out the
  // grid's end width up front and animate the columns alongside the rail.
  // The rail's width and min-width both animate now (so it slides open as
  // well as closed), so its end width comes from the same sizes the CSS
  // uses (.manager-sidebar and its closed/≤1100px rules) rather than a
  // mid-animation read.
  const sidebar = document.querySelector('.manager-sidebar') as HTMLElement | null;
  const homePanel = document.getElementById('panel-home');
  const gridEl = homePanel && homePanel.classList.contains('active') && window.innerWidth > 900
    ? document.querySelector('#panel-home .home-grid') as HTMLElement | null : null;
  const railBefore = sidebar ? sidebar.getBoundingClientRect().width : 0;
  const gridBefore = gridEl ? gridEl.getBoundingClientRect().width : 0;

  const open = document.body.classList.toggle('job-rail-open');

  const railAfter = sidebar ? (open ? (window.innerWidth <= 1100 ? 210 : 260) : 0) : railBefore;
  if (gridEl && railAfter !== railBefore) {
    gridEl.classList.add('rail-sync');
    applyHomeReflowTracks(gridBefore + (railBefore - railAfter));
    // transitionend normally ends this; the timer covers a transition that
    // never runs (e.g. reduced motion), so the faster timing can't linger
    // onto the next widget-expand animation.
    let done = false;
    const settle = function () {
      if (done) return;
      done = true;
      gridEl.removeEventListener('transitionend', onSettled);
      gridEl.classList.remove('rail-sync');
      renderHomeWorkflowMiniBoard();
    };
    const onSettled = function (e: Event) { if (e.target === gridEl) settle(); };
    gridEl.addEventListener('transitionend', onSettled);
    setTimeout(settle, 550);
  }
  if (open) renderJobListIfStale();
  const btn = document.getElementById('jobRailToggleBtn');
  if (btn) {
    btn.classList.toggle('active', open);
    btn.title = open ? 'Hide Jobs list' : 'Show Jobs list';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', String(open));
  }
}

// Mobile-only Jobs/Checklist/Calendar/Gantt/Board toggle (Home has no
// button of its own — see .mobile-view-switcher's own markup comment) —
// see .mobile-view-switcher and the body[data-mobile-view] rules under
// @media (max-width:480px).
// Each of these takes the full screen on a phone, so there's no "both
// visible" state to preserve here the way switchTab() does on desktop.
// Tapping whichever view is ALREADY active goes to Home instead of
// re-selecting it — same "turn off the tab you're in" gesture
// switchTabMorphed() uses on desktop, just without that function's
// shared-element morph (mobile never had that animation to begin with).
function setMobileView(view: string): void {
  if (view === document.body.dataset.mobileView && view !== 'home') view = 'home';
  document.body.dataset.mobileView = view;
  if (view === 'jobs') renderJobListIfStale();
  if (view === 'home') {
    switchTab('home');
  } else if (view === 'checklist') {
    switchTab('checklist');
  } else if (view === 'board') {
    switchTab('board');
  } else if (view === 'reports') {
    switchTab('reports');
  } else if (view === 'bunks') {
    switchTab('bunks');
  } else if (view === 'built' || view === 'ptoday' || view === 'ctoday' || view === 'csaws' || view === 'dtoday' || view === 'lyard' || view === 'pdeliver') {
    switchTab(view);
  } else if (view === 'gantt') {
    switchTab('gantt');
  } else if (view === 'calendar') {
    // Week view's 7-day hourly grid is a wide multi-column timeline, the
    // same category of problem the Gantt chart has — not mobile-ready, so
    // month/day are the only views offered here (the toggle to reach week
    // is hidden too, see .calendar-view-toggle-wrap). Guarded here (not
    // just hidden) in case a prior desktop session in this same page load
    // left calendarViewMode on 'week'. Day mode is fine on mobile, so it's
    // left alone if that's already where the user was — switching to
    // another mobile tab and back shouldn't lose their place.
    if (calendarViewMode === 'week') calendarViewMode = 'month';
    switchTab('calendar');
  }
  // switchTab() marks the matching navbar tab; Jobs has no panel of its
  // own, so mark the notch here for every view.
  document.querySelectorAll('#appNavNotch .nav-tab').forEach(function (b) {
    const on = (b as HTMLElement).dataset.tab === view;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

// ===== HOME WIDGET "EXPAND IN PLACE" =====
// A widget's own ⤢ button (separate from its header's homeWidgetGoTo()
// click, which still navigates away) grows it right there on the Home
// grid instead — see .home-grid's own CSS comment for the mechanism.
// Includes Job Chat (jobchat), which has no tab of its own and so isn't
// in HOME_WIDGET_FOR_TAB above.
const HOME_EXPAND_WIDGET_ID: Record<string, string> = {
  checklist: 'homeWidgetChecklist',
  calendar: 'homeWidgetCalendar',
  jobchat: 'homeWidgetJobChat',
  board: 'homeWidgetWorkflow',
  gantt: 'homeWidgetToday'
};
// Which of the 3 outer columns a widget lives in, and (for the two
// side groups) which row within its own .home-grid-left/-right — see
// those elements' own CSS comment for why each side tracks its row
// split independently instead of both columns sharing one grid-template-
// rows list the way an earlier version of this did. Job Chat's row is
// null: it's the center group's only widget, so expanding it never
// needs a row change.
const HOME_REFLOW_TRACK: Record<string, { col: string; row: number | null }> = {
  checklist: { col: 'left', row: 0 }, board: { col: 'left', row: 1 },
  jobchat: { col: 'center', row: null },
  calendar: { col: 'right', row: 0 }, gantt: { col: 'right', row: 1 }
};

// totalWidthOverride lets a caller whose own action is ALSO resizing
// .home-grid's container via a separate CSS transition (see
// toggleActivitySidebar()) supply the container's known END width up
// front, so this can write the new columns — and start ITS OWN
// grid-template-columns transition — immediately, in parallel with that
// other transition, instead of measuring the live (mid-transition, still
// wrong) DOM and only starting once the other one finishes. Every other
// caller (widget expand, window resize) omits it and keeps measuring the
// real DOM, unchanged.
function applyHomeReflowTracks(totalWidthOverride?: number): void {
  const grid = document.querySelector('#panel-home .home-grid') as HTMLElement | null;
  const leftGroup = document.querySelector('#panel-home .home-grid-left') as HTMLElement | null;
  const rightGroup = document.querySelector('#panel-home .home-grid-right') as HTMLElement | null;
  if (!grid || !leftGroup || !rightGroup) return;
  const track = homeExpandedWidgetId ? HOME_REFLOW_TRACK[homeExpandedWidgetId] : null;

  // Always computed as real pixel widths for all 3 columns, never mixed
  // with fr — a CSS transition can only animate a grid track between two
  // values of the SAME kind (px<->px or fr<->fr); a version of this that
  // pinned only the hero's column to a measured px width while the other
  // two stayed fr silently killed the animation for every track whose
  // kind changed between states, which was most of them (Karl noticed:
  // "I just lost the transition to expand a window"). Job Chat's own
  // column collapses to a fixed 52px whenever a CORNER widget is the
  // one expanded (it closes up into an icon + expand-button strip, see
  // the matching .is-collapsed-thin CSS) — the hero's own px width is
  // pinned to what it would already be under the normal
  // 3fr/0.55fr/0.55fr ratio with Job Chat at its usual size, so closing
  // Job Chat up doesn't also grow the hero; the freed space goes to the
  // opposite (already-smaller) side instead.
  const totalW = totalWidthOverride !== undefined ? totalWidthOverride : grid.getBoundingClientRect().width;
  const gapPx = 16;
  const trackSpace = Math.max(0, totalW - gapPx * 2);
  function weightedPx(weights: number[]): number[] {
    const sum = weights[0] + weights[1] + weights[2];
    return weights.map(function (w) { return Math.round(trackSpace * w / sum); });
  }
  let colPx: number[];
  if (!track) colPx = weightedPx([1, 0.8, 1]);
  else if (track.col === 'center') colPx = weightedPx([0.55, 3, 0.55]);
  else {
    const heroPx = Math.round(trackSpace * (3 / 4.1));
    const otherPx = Math.max(0, trackSpace - heroPx - 52);
    colPx = track.col === 'left' ? [heroPx, 52, otherPx] : [otherPx, 52, heroPx];
  }
  grid.style.gridTemplateColumns = colPx.map(function (v) { return v + 'px'; }).join(' ');

  const jobChatWidget = document.getElementById(HOME_EXPAND_WIDGET_ID.jobchat);
  if (jobChatWidget) jobChatWidget.classList.toggle('is-collapsed-thin', !!track && track.col !== 'center');

  // A side's own two rows split evenly UNLESS the expanded widget is
  // actually on that side — only then does its own row grow at the
  // other row's expense. Keeps the side that has nothing to do with
  // whichever widget expanded from getting dragged along uneven.
  function sideRows(side: string): number[] {
    if (track && track.col === side && track.row !== null) {
      const rows = [0.55, 0.55];
      rows[track.row] = 3;
      return rows;
    }
    return [1, 1];
  }
  leftGroup.style.gridTemplateRows = sideRows('left').map(function (v) { return v + 'fr'; }).join(' ');
  rightGroup.style.gridTemplateRows = sideRows('right').map(function (v) { return v + 'fr'; }).join(' ');
}

// Desktop-only (see .home-widget-expand-btn's own max-width:900px rule
// hiding the button itself) — .home-grid collapses to a single stacked
// column below that width via its own media query, and an inline
// grid-template-columns/rows here would silently outrank that rule
// (inline style beats a stylesheet media query regardless of specificity),
// wrecking the mobile layout. Guarded again on resize below.
function toggleHomeWidgetExpand(key: string, event?: Event): void {
  if (event) event.stopPropagation();
  if (window.innerWidth <= 900) return;
  homeExpandedWidgetId = (homeExpandedWidgetId === key) ? null : key;
  applyHomeReflowTracks();
  Object.keys(HOME_EXPAND_WIDGET_ID).forEach(function (k) {
    const el = document.getElementById(HOME_EXPAND_WIDGET_ID[k]);
    if (el) el.classList.toggle('is-expanded', k === homeExpandedWidgetId);
  });
  const stageBody = document.getElementById('homeStageBody');
  if (stageBody) stageBody.classList.toggle('is-expanded-view', homeExpandedWidgetId === 'board');
  renderHomeDashboard();
  // renderHomeWorkflowMiniBoard()'s bracket band measures real
  // .wsm-bar-col elements via getBoundingClientRect() — correct for the
  // FINAL layout, but Board's own column is one of the ones .home-grid's
  // .45s width transition is actively animating right in this same
  // tick, so that first measurement lands mid-flight and the bracket
  // ends up misaligned with the bars underneath it (Karl's own report:
  // "the workflow summary gets screwed up"). This isn't just Board's own
  // toggle either — Checklist shares its column, so expanding/collapsing
  // Checklist resizes Board's width too. Re-measure once the transition
  // actually settles, whichever widget triggered it.
  const gridEl = document.querySelector('#panel-home .home-grid');
  if (gridEl) {
    const onSettled = function (e: Event) {
      if (e.target !== gridEl) return;
      gridEl.removeEventListener('transitionend', onSettled);
      renderHomeWorkflowMiniBoard();
    };
    gridEl.addEventListener('transitionend', onSettled);
  }
}

// Same .is-resizing-live class for both branches below — even the
// mobile-collapse branch calls applyHomeReflowTracks() (to reset back to
// idle ratios) and shouldn't animate that either mid-drag.
let homeGridResizeSettleTimer: ReturnType<typeof setTimeout> | null = null;
window.addEventListener('resize', function () {
  renderJobListIfStale(); // the list may have just become visible (e.g. crossing into the phone layout)
  const grid = document.querySelector('#panel-home .home-grid');
  if (grid) grid.classList.add('is-resizing-live');
  clearTimeout(homeGridResizeSettleTimer as ReturnType<typeof setTimeout>);
  homeGridResizeSettleTimer = setTimeout(function () {
    if (grid) grid.classList.remove('is-resizing-live');
  }, 200);

  if (homeExpandedWidgetId && window.innerWidth <= 900) {
    homeExpandedWidgetId = null;
    applyHomeReflowTracks();
    document.querySelectorAll('.home-widget.is-expanded').forEach(function (el) { el.classList.remove('is-expanded'); });
    const stageBody = document.getElementById('homeStageBody');
    if (stageBody) stageBody.classList.remove('is-expanded-view');
    renderHomeDashboard();
  } else if (window.innerWidth > 900) {
    // Column widths are real pixel values (see applyHomeReflowTracks()'s
    // own comment), not self-adjusting fr units — recompute them against
    // the new window width on EVERY resize, expanded or idle. Previously
    // this only ran while a widget was expanded, so the idle grid (primed
    // to fixed px on its first render, to keep the very first expand
    // transition animatable) just froze at whatever width the page
    // happened to load at and never tracked the window afterward (Karl:
    // "the workflow summary doesn't move very smoothly when the window
    // expands and contracts" — it wasn't moving at all until some other
    // action, like expanding a widget, forced a recompute). The
    // .is-resizing-live class above keeps this snapping to the live
    // window width instead of chasing it through a freshly-restarted
    // .45s animation on every tick.
    applyHomeReflowTracks();
  }
});

// ===== HOME DASHBOARD =====
// Personal landing-tab dashboard, always the default tab (no per-user
// preference) — a greeting banner, a stat-tile row, then four widgets
// summarizing the active
// project: my open checklist items, overdue/due-soon jobs, a per-stage
// board bar chart, and (Project Admin+ only) recent activity. Everything
// here reads data other tabs already own; the only mutation reused is
// toggleMyChecklistItemDone() itself, so checking an item off from Home
// behaves identically to doing it from My Checklist.

const HOME_DUE_SOON_DAYS = 7;

interface HomeOverdueRow {
  job: Job;
  card: BoardCard;
  label: string;
  dueDate: Date;
  isOverdue: boolean;
  isToday: boolean;
}

// Last task finish across a phase's sub-phases (due markers and job-span
// rows skipped), or null when it has no dated tasks.
function phaseLastFinish(phase: ReturnType<typeof getJobPhases>[number]): Date | null {
  let last = '';
  getPhaseSubUnits(phase).forEach(function (sub) {
    realTasks(sub.tasks).forEach(function (t) {
      const f = validDate(t.finish) || validDate(t.start);
      if (f > last) last = f;
    });
  });
  return last ? new Date(last + 'T00:00:00') : null;
}

// Same visibility/archived gate buildMyChecklistRows() uses, deliberately
// WITHOUT its isChecklistStageVisibleToMe() check — that's a checklist-
// privacy control, unrelated to a job's due date. A card with no Due date
// falls back to its phase's last stage finish, so jobs the Gantt shows
// wrapping up appear here too. Finished work never counts, by the same rule
// Reports uses: a card in a finished-trigger column (isFinishedColumnId(),
// same columns buildCardEl()'s overdue badge excludes), or one whose last
// stage has already ended.
function buildHomeOverdueRows(): HomeOverdueRow[] {
  const todayMidnight = new Date(new Date().toDateString());
  const dueSoonCutoff = new Date(todayMidnight.getTime() + HOME_DUE_SOON_DAYS * 86400000);
  const rows: HomeOverdueRow[] = [];
  boardCards.forEach(function (card) {
    if (!card.column) return;
    if (isFinishedColumnId(card.column)) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived) return;
    const job = found.job;
    if (!isJobVisibleToMe(job)) return;
    const phases = getJobPhases(job);
    const phase = phases.find(function (p) { return (p.id || null) === (card.phaseId || null); });
    const lastFinish = phase ? phaseLastFinish(phase) : null;
    if (lastFinish && lastFinish < todayMidnight) return;
    const dueStr = validDate(card.due) || (lastFinish ? toIsoDate(lastFinish) : '');
    if (!dueStr) return;
    const dueDate = new Date(dueStr + 'T00:00:00');
    const isOverdue = dueDate < todayMidnight;
    const isDueSoon = !isOverdue && dueDate <= dueSoonCutoff;
    if (!isOverdue && !isDueSoon) return;
    // Splits the "due soon" half into its own today/later tiers for the
    // widget's own alert (see renderHomeOverdueWidget() below) — unused
    // by anything that only cares about isOverdue, so this is additive,
    // not a shape change.
    const isToday = !isOverdue && dueDate.getTime() === todayMidnight.getTime();
    const label = job.name + (phases.length > 1 && phase && !phase.isDefault ? ' — ' + phase.name : '');
    rows.push({ job: job, card: card, label: label, dueDate: dueDate, isOverdue: isOverdue, isToday: isToday });
  });
  rows.sort(function (a, b) {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    return a.dueDate.getTime() - b.dueDate.getTime();
  });
  return rows;
}

interface HomeStalledRow {
  job: Job;
  card: BoardCard;
  label: string;
  daysInStage: number;
  columnLabel: string;
}

// One pass over all cards to compute each board column's EFFECTIVE
// "stalled" threshold in days: the admin-configured floor
// (col.stalledAfterDays / DEFAULT_STALLED_AFTER_DAYS) raised to that
// column's own current median dwell time when the median is higher — so
// a column where long dwell is simply normal (jobs commonly sitting in
// Bid for months while a client decides) flags genuine outliers instead
// of nearly every card in it. Never goes below the configured floor, so
// admin control over the minimum stays intact. Fewer than 3 cards in a
// column isn't enough of a sample to call anything "typical" there, so
// that column just falls back to the configured floor alone. Shared by
// buildHomeStalledRows() below and board.ts's buildCardEl() so Home's
// "N cards stalled" count and the per-card badges never disagree about
// which cards actually count.
function computeColumnStalledFloors(): Record<string, number> {
  const now = Date.now();
  const daysByColumn: Record<string, number[]> = {};
  boardCards.forEach(function (card) {
    if (!card.column || !card.columnEnteredAt) return;
    if (isFinishedColumnId(card.column)) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived) return;
    if (!isJobVisibleToMe(found.job)) return;
    const days = Math.floor((now - (card.columnEnteredAt as number)) / 86400000);
    (daysByColumn[card.column] = daysByColumn[card.column] || []).push(days);
  });
  const floors: Record<string, number> = {};
  BOARD_COLUMNS.forEach(function (col) {
    const configured = (col.stalledAfterDays as number) || DEFAULT_STALLED_AFTER_DAYS;
    const list = (daysByColumn[col.id] || []).slice().sort(function (a, b) { return a - b; });
    if (list.length < 3) { floors[col.id] = configured; return; }
    const mid = Math.floor(list.length / 2);
    const median = list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
    floors[col.id] = Math.max(configured, median);
  });
  return floors;
}

// A genuinely different signal from buildHomeOverdueRows() above — time
// spent in the CURRENT stage (card.columnEnteredAt, stamped by
// setCardColumn()) rather than a due date. A card with no
// columnEnteredAt yet (predates that field, hasn't changed columns
// since) is treated as "unknown, not stalled" rather than backfilled —
// it'll get a real timestamp the next time it actually moves. Same
// finished-trigger/archived/visibility gates as buildHomeOverdueRows().
function buildHomeStalledRows(): HomeStalledRow[] {
  const now = Date.now();
  const rows: HomeStalledRow[] = [];
  const stalledFloors = computeColumnStalledFloors();
  boardCards.forEach(function (card) {
    if (!card.column || !card.columnEnteredAt) return;
    if (isFinishedColumnId(card.column)) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived) return;
    const job = found.job;
    if (!isJobVisibleToMe(job)) return;
    const col = BOARD_COLUMNS.find(function (c) { return c.id === card.column; });
    const thresholdDays = stalledFloors[card.column] || (col && col.stalledAfterDays as number) || DEFAULT_STALLED_AFTER_DAYS;
    const daysInStage = Math.floor((now - (card.columnEnteredAt as number)) / 86400000);
    if (daysInStage < thresholdDays) return;
    const phases = getJobPhases(job);
    const phase = phases.find(function (p) { return (p.id || null) === (card.phaseId || null); });
    const label = job.name + (phases.length > 1 && phase && !phase.isDefault ? ' — ' + phase.name : '');
    rows.push({ job: job, card: card, label: label, daysInStage: daysInStage, columnLabel: col ? col.label : card.column });
  });
  rows.sort(function (a, b) { return b.daysInStage - a.daysInStage; });
  return rows;
}

interface HomeStageSummaryRow {
  id: string;
  label: string;
  count: number;
}

// Counts visible boardCards per stage, mapped onto BOARD_COLUMNS in board
// order so every stage shows (including zero-count ones) rather than only
// stages that happen to have a card right now.
function buildHomeStageSummary(): HomeStageSummaryRow[] {
  const counts: Record<string, number> = {};
  boardCards.forEach(function (card) {
    if (!card.column) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived) return;
    if (!isJobVisibleToMe(found.job)) return;
    counts[card.column] = (counts[card.column] || 0) + 1;
  });
  return BOARD_COLUMNS.map(function (col) {
    return { id: col.id, label: col.label, count: counts[col.id] || 0 };
  });
}

interface HomeScheduleRow {
  job: Job;
  phaseId: string | null;
  subPhaseId: string | null;
  taskName: string;
  label: string;
  phaseName: string;
  start: Date;
  finish: Date;
  taskColor: string;
  // The task's own color only (null when it falls back to the job's) —
  // decides the Task pill's look, same split as the real Gantt's
  // taskPillColors().
  taskOwnColor: string | null;
}

// Every Gantt task from a visible job whose date range includes today —
// replaces the old admin-gated activity feed with something everyone can
// see (Gantt itself carries no tier restriction, same as Board/Calendar)
// and that's forward-looking ("what should be happening today") rather
// than a log of what already happened. pct is how far today falls
// through the task's start->finish window, for the mini progress bar.
function buildHomeTodayScheduleRows(): HomeScheduleRow[] {
  const todayMidnight = new Date(new Date().toDateString());
  const rows: HomeScheduleRow[] = [];
  jobs.forEach(function (job) {
    if (job.archived) return;
    if (!isJobVisibleToMe(job)) return;
    const phases = getJobPhases(job);
    phases.forEach(function (phase) {
      if (isPhaseFinishedOnBoard(job, phase.id)) return; // done on the Board: off the schedule
      // getPhaseSubUnits(), not phase.tasks directly — once a phase is
      // split into sub-phases, its real tasks live in
      // phase.subPhases[i].tasks and phase.tasks itself goes stale/empty
      // (see getPhaseSubUnits()'s own comment: every Gantt/Calendar
      // render path already goes through this same seam instead of
      // reading phase.tasks directly). Reading phase.tasks here meant
      // any task inside an actual sub-phase silently never showed up in
      // this widget at all, regardless of its dates.
      getPhaseSubUnits(phase).forEach(function (subUnit) {
        (subUnit.tasks || []).forEach(function (task) {
          if (!task.start || !task.finish) return;
          const start = new Date(task.start + 'T00:00:00');
          const finish = new Date(task.finish + 'T00:00:00');
          if (isNaN(start.getTime()) || isNaN(finish.getTime())) return;
          if (todayMidnight < start || todayMidnight > finish) return;
          const phaseName = phases.length > 1 && !phase.isDefault ? phase.name : '';
          const subPhaseName = !subUnit.isDefault ? subUnit.name : '';
          const nameParts = [phaseName, subPhaseName].filter(Boolean);
          const label = job.name + (nameParts.length ? ' — ' + nameParts.join(' — ') : '');
          rows.push({
            job: job, phaseId: phase.id, subPhaseId: subUnit.id, taskName: task.name || 'Untitled task',
            label: label, phaseName: nameParts.join(' — '), start: start, finish: finish,
            // Same fallback chain the Gantt bars themselves use (task's
            // own color, else its job's, else the app default).
            taskColor: task.color || job.color || '#3949ab',
            taskOwnColor: task.color || null
          });
        });
      });
    });
  });
  rows.sort(function (a, b) { return a.label.localeCompare(b.label); });
  return rows;
}

// Same shape/traversal as buildHomeTodayScheduleRows() above, but for the
// expanded-in-place widget's wider window (see toggleHomeWidgetExpand()):
// any task whose span overlaps [windowStart, windowEnd) at all, not just
// ones covering today specifically — the compact widget's narrower
// "must include today" filter would otherwise leave the wider strip
// mostly empty on either side of the middle column.
function buildHomeUpcomingScheduleRows(windowStart: Date, windowEnd: Date): HomeScheduleRow[] {
  const rows: HomeScheduleRow[] = [];
  jobs.forEach(function (job) {
    if (job.archived) return;
    if (!isJobVisibleToMe(job)) return;
    const phases = getJobPhases(job);
    phases.forEach(function (phase) {
      if (isPhaseFinishedOnBoard(job, phase.id)) return;
      getPhaseSubUnits(phase).forEach(function (subUnit) {
        (subUnit.tasks || []).forEach(function (task) {
          if (!task.start || !task.finish) return;
          const start = new Date(task.start + 'T00:00:00');
          const finish = new Date(task.finish + 'T00:00:00');
          if (isNaN(start.getTime()) || isNaN(finish.getTime())) return;
          if (finish < windowStart || start >= windowEnd) return;
          const phaseName = phases.length > 1 && !phase.isDefault ? phase.name : '';
          const subPhaseName = !subUnit.isDefault ? subUnit.name : '';
          const nameParts = [phaseName, subPhaseName].filter(Boolean);
          const label = job.name + (nameParts.length ? ' — ' + nameParts.join(' — ') : '');
          rows.push({
            job: job, phaseId: phase.id, subPhaseId: subUnit.id, taskName: task.name || 'Untitled task',
            label: label, phaseName: nameParts.join(' — '), start: start, finish: finish,
            taskColor: task.color || job.color || '#3949ab',
            taskOwnColor: task.color || null
          });
        });
      });
    });
  });
  rows.sort(function (a, b) { return a.start.getTime() - b.start.getTime() || a.label.localeCompare(b.label); });
  return rows;
}

interface HomeGanttUnclosedRow {
  job: Job;
  card: BoardCard;
  label: string;
}

// Feeds the Gantt widget's own "needs attention" alert (see
// renderHomeTodayScheduleWidget() below) — NOT "any task is
// behind schedule" (that read as noisy — a single slipped task is normal
// mid-job), but Karl's own, narrower bar: the entire phase's schedule has
// finished (every one of its tasks' effective due dates has already
// passed) and its board card STILL hasn't been moved into a
// finished-trigger column (see isFinishedColumnId() /
// toggleColumnFinishedTrigger()) — the schedule says done, the board
// disagrees. Same per-card loop buildHomeOverdueRows()/
// buildHomeStalledRows() already use, not a per-job/per-task one, so a
// job with several phases/cards is judged phase by phase — one phase
// finishing without its card moving is already worth flagging on its
// own, it doesn't need to wait for every other phase in the job to also
// finish first.
function buildHomeGanttUnclosedRows(): HomeGanttUnclosedRow[] {
  const todayMidnight = new Date(new Date().toDateString());
  const rows: HomeGanttUnclosedRow[] = [];
  boardCards.forEach(function (card) {
    if (!card.column) return;
    if (isFinishedColumnId(card.column)) return;
    const found = findJob(card.jobId as string);
    if (!found || found.job.archived) return;
    const job = found.job;
    if (!isJobVisibleToMe(job)) return;
    const phases = getJobPhases(job);
    const phase = phases.find(function (p) { return (p.id || null) === (card.phaseId || null); });
    if (!phase) return;
    // Effective due date per task — finish, falling back to start when a
    // task never got one (same fallback the original per-task version
    // used, Karl's own call). A task with neither, or any task still due
    // today or later, means this phase isn't confirmed done yet — bails
    // out (allDone = false) rather than guessing.
    let taskCount = 0;
    let allDone = true;
    getPhaseSubUnits(phase).forEach(function (subUnit) {
      (subUnit.tasks || []).forEach(function (task) {
        const dueStr = task.finish || task.start;
        const dueDate = dueStr ? new Date(dueStr + 'T00:00:00') : null;
        if (!dueDate || isNaN(dueDate.getTime())) { allDone = false; return; }
        taskCount++;
        if (dueDate >= todayMidnight) allDone = false;
      });
    });
    // No tasks at all isn't "done" — there was nothing to schedule
    // against, so there's nothing to say finished.
    if (!taskCount || !allDone) return;
    const label = job.name + (phases.length > 1 && !phase.isDefault ? ' — ' + phase.name : '');
    rows.push({ job: job, card: card, label: label });
  });
  rows.sort(function (a, b) { return a.label.localeCompare(b.label); });
  return rows;
}

function homeGreetingPhrase(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function renderHomeGreeting(): string {
  const name = getStoredDisplayName() || 'there';
  const dateStr = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  return '<div class="home-greeting-text">' + homeGreetingPhrase() + ', ' + escapeHtml(name) + '</div>' +
    '<div class="home-greeting-date">' + dateStr + '</div>';
}

// Builds props for home-checklist.tsx's widget component, shared by both
// the compact (top 6, flat) and expanded-in-place (every row, grouped by
// job — see toggleHomeWidgetExpand()) modes; which mode renders is the
// component's own call, driven by the `expanded` flag renderHomeDashboard()
// passes alongside these rows. Deliberately NOT built from a call into the
// real Checklist tab's own renderMyChecklistList(): that function's per-item
// assignee dropdown (myChecklistMsDropdownHtml()) stamps DOM ids keyed only
// by card+item id, and the real Checklist tab's panel can still be sitting
// in the DOM (just display:none — .tab-panel content isn't torn down on
// switch) with that same row already rendered there from an earlier visit.
// Reusing it here would risk two elements sharing one id. So: real data,
// real grouping, real primary actions (check off, open), just without that
// one sub-widget.
function buildHomeChecklistRowProps(rows: any[], expanded: boolean): HomeChecklistRowProps[] {
  const shown = expanded ? rows : rows.slice(0, 6);
  let lastJobId: string | null = null;
  return shown.map(function (row) {
    const item = row.item;
    const isGroupStart = expanded && row.job.id !== lastJobId;
    if (isGroupStart) lastJobId = row.job.id;
    return {
      rowKey: row.card.id + '-' + item.id,
      text: item.text,
      required: !!item.required,
      jobName: row.job.name,
      jobColor: row.job.color || '#3949ab',
      columnLabel: row.columnLabel,
      isGroupStart: isGroupStart,
      onToggleDone: function () { toggleMyChecklistItemDone(activeProjectId as string, row.card.id, row.columnId, item.id); },
      onOpenItem: function () { openMyChecklistItem(activeProjectId as string, row.card.id); },
    };
  });
}

// ===== HOME WIDGET ALERTS =====
// A dismissible "this needs you" strip inside a widget's own body — only
// ever built for a widget where something is ALREADY tracked as genuinely
// urgent (Calendar's overdue jobs, Board's stalled cards), never invented
// just because a widget has content, since every one of these widgets
// always shows something whenever there's anything to show at all.
// Dismissal is keyed to the exact SET of items behind the alert (job/card
// ids, not just a count) so it behaves the way "get rid of it" should:
// dismissing "3 overdue" silences those specific 3 jobs; the moment even
// one of them changes — resolved, or a different job goes overdue instead
// — the signature changes and the alert reads as new again, even if the
// count happens to land back on 3. Persisted to localStorage (not just
// this session) since a dismissal that came back on next reload would
// defeat the point of dismissing it.
const HOME_ALERT_DISMISS_KEY = 'gantt_home_widget_alerts_dismissed_v1';
function getDismissedHomeWidgetAlerts(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(HOME_ALERT_DISMISS_KEY) || '{}'); } catch (e) { return {}; }
}
function isHomeWidgetAlertDismissed(alertId: string, signature: string): boolean {
  return getDismissedHomeWidgetAlerts()[alertId] === signature;
}
// Factored out of dismissHomeWidgetAlert() below so the Preact-rendered
// Overdue widget's own dismiss handler (buildHomeAlertProps()) can reuse
// just the persistence half — it re-renders instead of doing dismissHome
// WidgetAlert()'s own raw `el.remove()`, which would desync Preact's vdom
// from the live DOM now that this alert can sit inside a Preact subtree
// (see home-calendar.tsx's own header comment).
function persistHomeWidgetAlertDismissal(alertId: string, signature: string): void {
  const dismissed = getDismissedHomeWidgetAlerts();
  dismissed[alertId] = signature;
  localStorage.setItem(HOME_ALERT_DISMISS_KEY, JSON.stringify(dismissed));
}
function dismissHomeWidgetAlert(event: Event, alertId: string, signature: string): void {
  event.stopPropagation();
  persistHomeWidgetAlertDismissal(alertId, signature);
  const el = document.getElementById('homeAlert-' + alertId);
  if (el) el.remove();
}
// Builds one dismissible widget alert's props — shared by every Home
// widget that has one (Overdue/Calendar's three-tier split below, the
// Workflow mini-board's stalled-card count, the Today-schedule widget's
// unclosed-job count). ids: the real job/card ids behind this alert, used
// ONLY to build its dismiss signature (see persistHomeWidgetAlertDismissal()) —
// never rendered. tier: 'overdue' (default, red), 'today' (amber), or
// 'soon' (blue) — see the .tier-today/.tier-soon CSS. Severity color, not
// urgency filtering; whether something qualifies at all is still entirely
// up to the caller. Returns null (render nothing) when there's nothing to
// alert on, or the current set is already dismissed.
//
// The three-tier split below (worst first: overdue red / today amber /
// later-this-week blue) is the very first "Needs Attention" mockup's own
// split, kept as three independently-dismissible alerts instead of one
// merged cross-widget panel. Shared by both Overdue's compact widget and
// its expanded-in-place grid — the alerts themselves don't depend on
// which body is showing underneath them.
function buildHomeAlertProps(alertId: string, ids: string[], text: string, tier?: string): HomeAlertProps | null {
  if (!ids.length) return null;
  const signature = ids.slice().sort().join(',');
  if (isHomeWidgetAlertDismissed(alertId, signature)) return null;
  return {
    alertId: alertId,
    text: text,
    tier: tier,
    // Persists the dismissal, same as dismissHomeWidgetAlert(), but then
    // re-renders instead of reaching for the DOM directly — see
    // persistHomeWidgetAlertDismissal()'s own comment for why, now that
    // this alert lives inside a Preact-owned subtree.
    onDismiss: function (e: Event) {
      e.stopPropagation();
      persistHomeWidgetAlertDismissal(alertId, signature);
      renderHomeDashboard();
    },
  };
}
function buildHomeOverdueAlertProps(rows: HomeOverdueRow[]): HomeAlertProps[] {
  const overdueRows = rows.filter(function (r) { return r.isOverdue; });
  const todayRows = rows.filter(function (r) { return !r.isOverdue && r.isToday; });
  const soonRows = rows.filter(function (r) { return !r.isOverdue && !r.isToday; });
  const alerts: HomeAlertProps[] = [];
  const overdueAlert = buildHomeAlertProps('calendar-overdue', overdueRows.map(function (r) { return r.card.id; }),
    overdueRows.length + (overdueRows.length === 1 ? ' job overdue' : ' jobs overdue'));
  if (overdueAlert) alerts.push(overdueAlert);
  const todayAlert = buildHomeAlertProps('calendar-today', todayRows.map(function (r) { return r.card.id; }),
    todayRows.length + (todayRows.length === 1 ? ' job due today' : ' jobs due today'), 'today');
  if (todayAlert) alerts.push(todayAlert);
  const soonAlert = buildHomeAlertProps('calendar-soon', soonRows.map(function (r) { return r.card.id; }),
    soonRows.length + (soonRows.length === 1 ? ' job due soon' : ' jobs due soon'), 'soon');
  if (soonAlert) alerts.push(soonAlert);
  return alerts;
}

// Row click reuses openMyChecklistItem() directly — despite the name,
// that function is already generic (cross-project switch +
// openEditCard()), nothing checklist-item-specific about it.
function renderHomeOverdueWidgetCompactInto(containerEl: HTMLElement, rows: HomeOverdueRow[]): void {
  const alerts = buildHomeOverdueAlertProps(rows);
  if (!rows.length) {
    renderHomeOverdueWidgetInto(containerEl, { alerts: alerts, expanded: false, empty: true });
    return;
  }
  const mini = buildHomeCalendarMiniMonthProps(rows);
  renderHomeOverdueWidgetInto(containerEl, { alerts: alerts, expanded: false, empty: false, compactHeadLabel: mini.headLabel, compactCells: mini.cells });
}

// Shared by the compact mini-month and the expanded grid below — a
// month's worth of calendar-grid dates (this week-grid math, not the
// job/bar data, is identical either way).
function buildHomeMonthGridDates(): { cellDates: Date[]; month: number; today: Date } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const year = today.getFullYear(), month = today.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(firstOfMonth);
  gridStart.setDate(gridStart.getDate() - firstOfMonth.getDay());
  const cellDates: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    d.setHours(0, 0, 0, 0);
    cellDates.push(d);
  }
  return { cellDates: cellDates, month: month, today: today };
}

// Pure data/lane-packing pass behind the expanded grid's real job bars —
// ports renderMonthCalendar()'s own data/lane-packing (the real Calendar
// tab, month view): buildCalendarJobRows(getVisibleJobs()) for job task
// spans plus flattenCalendarEventsForRange() for standalone events, laid
// out with the identical per-week lane-packing pass — so a job's actual
// scheduled date range shows as a real multi-day bar, same as the real
// page. No DOM/rendering here — see renderHomeCalendarExpandedInto()
// below for why that has to happen in a second pass, after real layout
// exists to measure against.
function buildHomeCalendarExpandedLayout(cellDates: Date[]): { numRows: number; rowLanes: number[]; rowSegments: any[][] } {
  const flatRows = buildCalendarJobRows(getVisibleJobs());
  const allJobs: any[] = flatRows.map(function (row: any, flatIdx: number) {
    return {
      flatIdx: flatIdx, job: row.job, task: row.task,
      start: new Date(row.task.start + 'T00:00:00'), finish: new Date(row.task.finish + 'T00:00:00'),
      phaseId: row.phaseId, phaseName: row.phaseName, subPhaseId: row.subPhaseId, subPhaseName: row.subPhaseName
    };
  });
  flattenCalendarEventsForRange(cellDates[0], cellDates[41]).forEach(function (row: any, i: number) {
    allJobs.push({ flatIdx: 'ce-' + i, job: row.job, task: row.task, start: row.start, finish: row.finish });
  });

  const numRows = 6;
  const rowLanes: number[] = [], rowSegments: any[][] = [];
  for (let row = 0; row < numRows; row++) {
    const rowStart = cellDates[row * 7], rowEnd = cellDates[row * 7 + 6];
    const segs = allJobs.filter(function (j) { return j.finish >= rowStart && j.start <= rowEnd; })
      .map(function (j) {
        const clampedStart = j.start < rowStart ? rowStart : j.start;
        const clampedFinish = j.finish > rowEnd ? rowEnd : j.finish;
        return {
          job: j.job, task: j.task, phaseId: j.phaseId, phaseName: j.phaseName, subPhaseId: j.subPhaseId, subPhaseName: j.subPhaseName,
          colStart: Math.round((clampedStart.getTime() - rowStart.getTime()) / 86400000),
          colEnd: Math.round((clampedFinish.getTime() - rowStart.getTime()) / 86400000),
          isTrueStart: j.start.getTime() === clampedStart.getTime(),
          isTrueEnd: j.finish.getTime() === clampedFinish.getTime(),
          spanWindowOffset: Math.round((clampedStart.getTime() - j.start.getTime()) / 86400000),
          lane: 0
        };
      })
      .sort(function (a, b) { return a.colStart - b.colStart || (a.colEnd - a.colStart) - (b.colEnd - b.colStart); });
    const laneEndCols: number[] = [];
    segs.forEach(function (seg) {
      let lane = laneEndCols.findIndex(function (endCol) { return endCol < seg.colStart; });
      if (lane === -1) { lane = laneEndCols.length; laneEndCols.push(seg.colEnd); }
      else { laneEndCols[lane] = seg.colEnd; }
      seg.lane = lane;
    });
    rowLanes.push(laneEndCols.length);
    rowSegments.push(segs);
  }
  return { numRows: numRows, rowLanes: rowLanes, rowSegments: rowSegments };
}

// Expanded-in-place Calendar (see toggleHomeWidgetExpand()) — a real
// month grid with real job bars, NOT the compact widget below at a
// bigger size: the compact widget only marks due dates (a thin strip per
// day), it has no bar layout to just give more room to.
//
// Two Preact render passes, not one: bar top/left/width need the day
// cells' own real layout (offsetTop, row width) to compute against, which
// only exists once those cells are actually in the DOM — same reason the
// real Calendar tab's own month view measures real .cal-day elements
// before laying out its bars (see renderMonthCalendar() in calendar.ts).
// The first pass renders the grid with no bars; the second pass renders
// the SAME cell tree (so Preact reuses those nodes, no DOM churn) plus
// the now-measured bars.
//
// Bar markup still comes from buildCalBarHtml() (kept in calendar.ts
// specifically for this reuse) — see home-calendar.tsx's own header
// comment for why it's rendered via dangerouslySetInnerHTML on the bar's
// own element rather than reimplemented as JSX or wrapped in an extra
// element. Click-to-open is wired directly per bar below instead of
// reusing the real Calendar's delegated mousedown/drag listener (that's
// attached only to #calendarDays), and drag handles (which come along in
// buildCalBarHtml()'s markup for free but have nothing listening for them
// in this context) are stripped so they don't sit there as dead
// affordances.
// Bars from this widget's last successful render, reused as pass 1's
// filler below instead of an empty array — see renderHomeCalendarExpandedInto()'s
// own comment for why. Fine to leave stale when the widget isn't showing
// (compact mode, or a different tab) — it's overwritten on the very next
// expanded render and never read anywhere else.
let lastHomeCalendarExpandedBars: HomeCalExpandedBarProps[] = [];
function renderHomeCalendarExpandedInto(containerEl: HTMLElement, rows: HomeOverdueRow[]): void {
  const alerts = buildHomeOverdueAlertProps(rows);
  const grid = buildHomeMonthGridDates();
  const layout = buildHomeCalendarExpandedLayout(grid.cellDates);

  const cells: HomeCalExpandedCellProps[] = [];
  for (let row = 0; row < layout.numRows; row++) {
    const minH = CAL_DAYNUM_H + Math.max(layout.rowLanes[row], 1) * (CAL_BAR_H + CAL_BAR_GAP) + 10;
    for (let col = 0; col < 7; col++) {
      const cellDate = grid.cellDates[row * 7 + col];
      cells.push({
        cellKey: toIsoDate(cellDate),
        dayNum: cellDate.getDate(),
        isOutside: cellDate.getMonth() !== grid.month,
        isToday: cellDate.getTime() === grid.today.getTime(),
        minHeight: minH,
      });
    }
  }

  // Pass 1: cells (freshly computed) plus whatever bars were on screen a
  // moment ago (stale positions, momentarily) rather than none at all —
  // bars are position:absolute, so they contribute nothing to the cells'
  // own layout either way, and this lets Preact match pass 2's
  // same-barKey bars against these SAME nodes instead of tearing every
  // bar down and rebuilding it on every single dashboard render (this
  // widget's underlying schedule data rarely changes between renders,
  // even though renderHomeDashboard() itself runs often).
  renderHomeOverdueWidgetInto(containerEl, { alerts: alerts, expanded: true, expandedCells: cells, expandedBars: lastHomeCalendarExpandedBars });

  const daysGrid = containerEl.querySelector('#homeCalDaysGrid') as HTMLElement;
  const cellEls = daysGrid.querySelectorAll('.cal-day');
  const getCell = function (row: number, col: number) { return cellEls[row * 7 + col] as HTMLElement; };
  // Just a scratch value to feed buildCalBarHtml()'s own internal pixel
  // math (a multi-segment cluster bar divides this width to place its
  // inner stripe blocks) — never used as the bar's actual on-screen
  // size. Whatever it is at this exact instant is fine, stale or not,
  // since every value derived from it below gets turned back into a
  // percentage of this SAME number, which cancels out.
  const dayColPxEstimate = Math.max(1, daysGrid.getBoundingClientRect().width / 7);

  const bars: HomeCalExpandedBarProps[] = [];
  for (let row = 0; row < layout.numRows; row++) {
    layout.rowSegments[row].forEach(function (seg: any, segIdx: number) {
      const startCell = getCell(row, seg.colStart);
      // Percent-of-row, not startCell.offsetLeft/offsetWidth — this
      // widget's own column is what .home-grid's expand transition is
      // actually resizing (see toggleHomeWidgetExpand()'s own comment on
      // this exact spot), so a pixel measurement taken before that
      // finishes is stale and the bar visibly snaps once it catches up.
      // A day is always exactly 1/7 of the row regardless of the row's
      // current pixel width, so this stays correct at every frame of the
      // animation instead of needing a second pass once it settles.
      const leftPct = (seg.colStart / 7) * 100;
      const widthPct = ((seg.colEnd - seg.colStart + 1) / 7) * 100;
      // Vertical position, unlike horizontal, isn't in the middle of an
      // animating dimension here — .home-cal-weekday-row/#homeCalDaysGrid
      // give each row a fixed content height (see their own CSS), not a
      // share of the widget's own (also-animating) available height, so
      // offsetTop is already stable and safe to read synchronously.
      const top = startCell.offsetTop + CAL_DAYNUM_H + seg.lane * (CAL_BAR_H + CAL_BAR_GAP);
      const widthPxEstimate = dayColPxEstimate * (seg.colEnd - seg.colStart + 1);
      // A detached scratch element, never inserted into the live
      // document — used only to compute the bar's final class/style/
      // innerHTML via the same DOM APIs buildCalBarHtml()'s old caller
      // used, then read back off as plain values for Preact (see
      // home-calendar.tsx's ExpandedBar).
      const wrap = document.createElement('div');
      wrap.innerHTML = buildCalBarHtml(seg, 0, top, widthPxEstimate);
      const barEl = wrap.firstElementChild as HTMLElement;
      barEl.style.left = leftPct + '%';
      barEl.style.width = widthPct + '%';
      barEl.style.cursor = 'pointer';
      // A multi-segment cluster's own inner stripe blocks (see
      // buildCalBarHtml()'s innerBlocksHtml) come back positioned in
      // pixels against widthPxEstimate above — convert those to percent
      // of that same estimate too, so they stay proportionally correct
      // inside the bar regardless of what its own width later animates
      // to (a plain single-fill bar has none of these; the loop is a
      // no-op for it).
      barEl.querySelectorAll('.cal-bar-segment').forEach(function (segEl) {
        const segLeftPx = parseFloat((segEl as HTMLElement).style.left) || 0;
        const segWidthPx = parseFloat((segEl as HTMLElement).style.width) || 0;
        (segEl as HTMLElement).style.left = (segLeftPx / widthPxEstimate * 100) + '%';
        (segEl as HTMLElement).style.width = (segWidthPx / widthPxEstimate * 100) + '%';
      });
      barEl.querySelectorAll('[data-drag]').forEach(function (h) { h.remove(); });
      bars.push({
        barKey: seg.job.id + '::' + seg.task.id + '::' + (seg.phaseId || '') + '::' + (seg.subPhaseId || '') + '::' + row,
        className: barEl.className,
        styleCssText: barEl.getAttribute('style') || '',
        title: barEl.title,
        innerHtml: barEl.innerHTML,
        onClick: function () {
          if (isCalendarEventTaskId(seg.task.id)) {
            const parsed = parseCalendarEventTaskId(seg.task.id);
            openEditCalendarEvent(parsed.eventId, parsed.sourceDate);
          } else if (seg.job.isLinkedReference) {
            jumpToLinkedJobReference(seg.job);
          } else {
            calendarOpenJob(seg.job.id, seg.task.id, seg.phaseId);
          }
        },
      });
    });
  }

  // Pass 2: same cell tree (Preact reuses those nodes, no DOM churn) plus
  // the now-measured bars — reusing THEIR previous nodes too wherever a
  // bar's barKey matches one from pass 1 (see lastHomeCalendarExpandedBars
  // above).
  lastHomeCalendarExpandedBars = bars;
  renderHomeOverdueWidgetInto(containerEl, { alerts: alerts, expanded: true, expandedCells: cells, expandedBars: bars });
}

// A real (tiny) month grid — today's month, leading/trailing days from
// the adjacent months filled in to complete each week row, same shape
// the real Calendar's own month view uses. Each day that has an overdue
// or due-soon job gets a thin bar in that job's own color (deduped —
// two cards for the same job on the same day still draw just one bar),
// capped at 3 so a genuinely packed day doesn't blow out the cell. A day
// with an actual overdue job also gets a thin red top edge, so severity
// and job identity stay two separate signals instead of the bar color
// having to carry both. Every cell is clickable — jumps the real
// Calendar to that day's month, not just switching tabs blind.
function buildHomeCalendarMiniMonthProps(rows: HomeOverdueRow[]): { headLabel: string; cells: HomeCalMiniMonthCellProps[] } {
  const grid = buildHomeMonthGridDates();
  const today = grid.today, month = grid.month;
  const firstOfMonth = new Date(today.getFullYear(), month, 1);
  const daysInMonth = new Date(today.getFullYear(), month + 1, 0).getDate();
  const gridStart = new Date(today.getFullYear(), month, 1 - firstOfMonth.getDay());
  const totalCells = Math.ceil((firstOfMonth.getDay() + daysInMonth) / 7) * 7;

  const byDate: Record<string, HomeOverdueRow[]> = {};
  rows.forEach(function (row) {
    const key = toIsoDate(row.dueDate);
    (byDate[key] || (byDate[key] = [])).push(row);
  });

  const cells: HomeCalMiniMonthCellProps[] = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(gridStart.getTime() + i * 86400000);
    const dayRows = byDate[toIsoDate(cellDate)] || [];
    const hasOverdue = dayRows.some(function (r) { return r.isOverdue; });
    const seenJobIds: Record<string, boolean> = {};
    const barColors: string[] = [];
    dayRows.forEach(function (r) {
      if (seenJobIds[r.job.id]) return;
      seenJobIds[r.job.id] = true;
      barColors.push(r.job.color || '#3949ab');
    });
    cells.push({
      cellKey: toIsoDate(cellDate),
      dayNum: cellDate.getDate(),
      otherMonth: cellDate.getMonth() !== month,
      isToday: cellDate.getTime() === today.getTime(),
      hasOverdue: hasOverdue,
      barColors: barColors.slice(0, 3),
      onClick: (function (d) {
        return function () {
          calendarViewDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
          calendarViewMode = 'month';
          switchTabMorphed('calendar');
        };
      })(cellDate),
    });
  }
  return { headLabel: firstOfMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), cells: cells };
}

// A mini version of the real Board Workflow Strip: one vertical bar per
// BOARD_COLUMNS entry (not merged by item — Karl's ask, "have the bars
// be vertical underneath them to represent the boards"), height scaled
// to its card count, with the same bracket-over-columns band on top
// (buildWorkflowStageData()'s grouping — an item spanning several
// adjacent boards still stretches its bracket across their bars).
// Called from renderHomeDashboard(); unlike the real strip it isn't
// re-triggered on window resize — this widget's own width is stable
// once Home is on screen, no board-column drag/reorder to react to.
function renderHomeWorkflowMiniBoard(): void {
  const barsWrap = document.getElementById('wsmBarsWrap');
  const track = document.getElementById('wsmBracketTrack');
  if (!barsWrap || !track) return;

  const alertEl = document.getElementById('homeStageAlert');
  if (alertEl) {
    const stalledRows = buildHomeStalledRows();
    renderHomeStageAlertInto(alertEl, buildHomeAlertProps('board', stalledRows.map(function (r) { return r.card.id; }),
      stalledRows.length + (stalledRows.length === 1 ? ' card stalled' : ' cards stalled')));
  }

  const perColumnCounts: Record<string, number> = {};
  buildHomeStageSummary().forEach(function (s) { perColumnCounts[s.id] = s.count; });
  const total = Object.keys(perColumnCounts).reduce(function (n, id) { return n + perColumnCounts[id]; }, 0);

  if (!total) {
    renderWsmBarsInto(barsWrap, [], true);
    renderWsmBracketInto(track, []);
    return;
  }

  const MAX_BAR_H = 80;
  const max = Math.max.apply(null, BOARD_COLUMNS.map(function (c) { return perColumnCounts[c.id] || 0; }).concat([1]));

  const bars: HomeWsmBarProps[] = BOARD_COLUMNS.map(function (col) {
    const count = perColumnCounts[col.id] || 0;
    // Bar color: same logic as the real bracket — the board's own
    // workflow item color if it has one, else the neutral fallback —
    // so a bar always matches the bracket segment sitting above it.
    const item = col.workflowItemId ? WORKFLOW_ITEMS.find(function (i) { return i.id === col.workflowItemId; }) : null;
    const color = item ? item.color : 'var(--text-light)';
    const h = Math.max(4, Math.round((count / max) * MAX_BAR_H));
    const title = count + ' job' + (count === 1 ? '' : 's') + ' in ' + col.label;
    return {
      colId: col.id, label: col.label, count: count, heightPx: h, color: color, title: title,
      onClick: function () { switchTabMorphed('board'); scrollToBoardColumn(col.id); },
    };
  });
  renderWsmBarsInto(barsWrap, bars, false);

  // Bracket band — same grouping (buildWorkflowStageData()) and same
  // measure-the-real-elements technique renderBoardWorkflowStrip() uses,
  // just measured against these .wsm-bar-col elements instead of real
  // .board-column ones, and scaled down. Bars just got their own render
  // pass above, so their real layout exists to measure against here.
  const wrapperRect = barsWrap.getBoundingClientRect();
  const segments: HomeWsmBracketSegmentProps[] = buildWorkflowStageData().map(function (g) {
    const firstEl = barsWrap.querySelector('.wsm-bar-col[data-column="' + g.firstColId + '"]') as HTMLElement | null;
    const lastEl = barsWrap.querySelector('.wsm-bar-col[data-column="' + g.lastColId + '"]') as HTMLElement | null;
    if (!firstEl || !lastEl) return null;
    const left = firstEl.getBoundingClientRect().left - wrapperRect.left + barsWrap.scrollLeft;
    const right = lastEl.getBoundingClientRect().right - wrapperRect.left + barsWrap.scrollLeft;
    return { segKey: g.firstColId + '-' + g.lastColId, label: g.label, color: g.color || null, left: left, width: right - left };
  }).filter(Boolean) as HomeWsmBracketSegmentProps[];
  renderWsmBracketInto(track, segments);

  barsWrap.onscroll = function () {
    track.style.transform = 'translateX(-' + barsWrap.scrollLeft + 'px)';
  };
}

// Recomputes the bracket band on resize — its segment positions are
// measured in real pixels (see above), so a window drag leaves them
// stale relative to the bars underneath unless re-measured, same
// reasoning as renderBoardWorkflowStrip()'s own resize listener below.
// Debounced like the Calendar's own resize listener above, since a drag
// fires 'resize' many times in quick succession and this does a full
// innerHTML rebuild, not just a style write (unlike applyHomeReflowTracks()'s
// own undebounced resize listener, which only writes inline styles).

// Expanded-in-place Board (see toggleHomeWidgetExpand()) — real kanban
// columns, cards built from the exact same buildCardEl() the real Board
// tab's own pre-Preact code used, so cards here are fully real: click
// opens the real edit modal (openEditCard()), badges/checklist-progress/
// due-date all match. Safe to reuse directly (unlike the Checklist
// expansion's own reuse decision, see renderHomeChecklistWidgetExpanded()'s
// comment) because buildCardEl() keys everything off el.dataset.id, never
// a DOM id, so two copies of the same card existing at once (one here, one
// on the real Board tab's own possibly-still-rendered-but-hidden panel)
// can't collide. Column order/labels come straight from BOARD_COLUMNS,
// same as the real board and the mini bar-chart summary above.
//
// Column chrome renders via Preact (home-board-expanded.tsx); cards render
// imperatively straight after, into the `.home-board-cards` div Preact
// left empty for exactly this — see that file's own header comment for
// why cards themselves couldn't make the same jump buildCalBarHtml()'s
// onclick-string bars did.
function renderHomeWorkflowExpandedBoard(): void {
  const container = document.getElementById('homeBoardExpanded');
  if (!container) return;

  const cardsByCol: Record<string, BoardCard[]> = {};
  const columnProps: HomeBoardColumnProps[] = BOARD_COLUMNS.map(function (col) {
    const cards = boardCards.filter(function (c) { return c.column === col.id && !isCardFromArchivedJob(c) && isCardVisibleToMe(c); });
    cardsByCol[col.id] = cards;
    // Same treatment renderBoard() gives the real .board-column when a
    // board has its own color set (BOARD_COLOR_PRESETS, via ⋮ Settings →
    // Color) — the whole column, not just its header, so it reads the
    // same way here as it does on the real Board tab.
    let colStyle: Record<string, string> | undefined;
    let headStyle: Record<string, string> | undefined;
    if (col.color) {
      const cc = boardColumnColors(col.color as string);
      colStyle = { background: cc.background };
      headStyle = { color: cc.title };
    }
    return { colId: col.id, label: col.label, count: cards.length, colStyle: colStyle, headStyle: headStyle };
  });
  renderHomeBoardColumnsInto(container, columnProps);

  BOARD_COLUMNS.forEach(function (col) {
    const cardsWrap = container.querySelector('.home-board-cards[data-column="' + col.id + '"]') as HTMLElement | null;
    if (!cardsWrap) return;
    cardsWrap.innerHTML = '';
    const cards = cardsByCol[col.id];
    if (!cards.length) {
      cardsWrap.innerHTML = '<div class="home-board-col-empty">No cards</div>';
    } else {
      cards.forEach(function (card) { cardsWrap.appendChild(buildCardEl(card)); });
    }
  });
}

// Click reuses editJob() directly — the same handler Calendar's own job
// clicks forward to, so this behaves exactly like clicking that task
// anywhere else in the app.
// Window width for the mini-Gantt strip below (compact default; the
// expanded-in-place widget passes a wider windowDays instead — see
// toggleHomeWidgetExpand()) — the CSS itself reads this count from
// --home-gantt-days (default 7, see .home-mini-gantt-days/-row/-track),
// which renderHomeDashboard() sets to match whatever's passed here. Odd
// on purpose so today lands exactly in the middle column rather than
// off-center.
//
// A genuinely local `const` (not an index.html `var`) — renderHomeDashboard(),
// its only other reader, lives in this same module, so nothing outside
// home.ts needs to see this.
const HOME_MINI_GANTT_WINDOW_DAYS = 7;
function renderHomeTodayScheduleWidgetInto(containerEl: HTMLElement, rows: HomeScheduleRow[], windowDays?: number, emptyLabel?: string): void {
  windowDays = windowDays || HOME_MINI_GANTT_WINDOW_DAYS;
  const unclosedRows = buildHomeGanttUnclosedRows();
  const alert = buildHomeAlertProps('gantt-unclosed', unclosedRows.map(function (r) { return r.card.id; }),
    unclosedRows.length + (unclosedRows.length === 1 ? ' job finished, not closed out' : ' jobs finished, not closed out'));
  if (!rows.length) {
    renderHomeTodayWidgetInto(containerEl, { alert: alert, empty: true, emptyLabel: emptyLabel || 'Nothing scheduled today.', days: [], todayLeftFraction: 0, rows: [] });
    return;
  }

  // A real (tiny) week strip — today ± a few days, positioned/sized bars
  // like the actual Gantt uses, rather than each task's own isolated 0-100%
  // fill — see .home-mini-gantt's own CSS comment for the full rationale.
  const todayMidnight = new Date(new Date().toDateString());
  const halfWindow = Math.floor(windowDays / 2);
  const windowStart = new Date(todayMidnight.getTime() - halfWindow * 86400000);
  const windowEnd = new Date(windowStart.getTime() + windowDays * 86400000);

  const days: HomeMiniGanttDayProps[] = [];
  for (let i = 0; i < windowDays; i++) {
    const d = new Date(windowStart.getTime() + i * 86400000);
    days.push({
      dayKey: toIsoDate(d),
      dow: formatDate(d, { weekday: 'short' }),
      dayNum: d.getDate(),
      isToday: i === halfWindow,
    });
  }

  const ganttRows: HomeMiniGanttRowProps[] = rows.map(function (row) {
    // Clip each bar to the visible window, same as the real Gantt's own
    // bars do at the scrolled-off edges of its timeline — a task that
    // started before the window or finishes after it still shows, just
    // flush against that edge instead of vanishing or overflowing.
    const clippedStart = row.start < windowStart ? windowStart : row.start;
    const clippedFinishExclusive = row.finish >= windowEnd ? windowEnd : new Date(row.finish.getTime() + 86400000);
    const leftPct = (getDaysDiff(windowStart, clippedStart) / (windowDays as number)) * 100;
    const widthPct = Math.max((getDaysDiff(clippedStart, clippedFinishExclusive) / (windowDays as number)) * 100, 6);
    const jobColor = row.job.color || '#3949ab';
    const barColor = ganttPastel(row.taskColor);
    const titleText = row.label + (row.phaseName ? ' — ' + row.phaseName : '');
    // Task pill: same rule as the real Gantt's Task column (see
    // taskPillColors() in gantt.ts) — a task's own color is its board
    // column's pastel, used as-is with the Board header's label-text rule;
    // a colorless task falls back to the softened job color.
    const cc = row.taskOwnColor ? boardColumnColors(row.taskOwnColor) : null;
    const pill = softChip(jobColor);
    const taskPillBg = cc ? cc.background : pill.background;
    const taskPillText = cc ? cc.title : pill.color;
    return {
      rowKey: row.job.id + '::' + row.taskName + '::' + (row.phaseId || '') + '::' + (row.subPhaseId || ''),
      taskName: row.taskName,
      title: titleText,
      leftPct: leftPct,
      widthPct: widthPct,
      barColor: barColor,
      jobColor: jobColor,
      // De-chromed on-bar job tag, same as the real Gantt's
      // .task-bar-job-tag: plain text in the job's own hue, contrast-
      // adjusted against this bar's actual fill (the task's softened
      // color, which can differ from the job's).
      jobTagColor: tintedTextColor(jobColor, ganttPastelHex(row.taskColor)),
      taskPillBg: taskPillBg,
      taskPillText: taskPillText,
      jobName: row.job.name,
      // subPhaseId only ever shows up alongside a real phaseId (sub-phases
      // can only exist on a real phase, never on the synthetic no-phases
      // default — see getJobPhases()/getPhaseSubUnits()), so there's no
      // "subPhaseId but no phaseId" case to special-case here.
      onClick: function () { editJob(row.job.id, row.phaseId || undefined, row.subPhaseId || undefined); },
    };
  });

  renderHomeTodayWidgetInto(containerEl, {
    alert: alert, empty: false, emptyLabel: '', days: days, todayLeftFraction: halfWindow / windowDays, rows: ganttRows,
  });
}

// ===== HOME JOB CHAT WIDGET =====
// Aggregates every visible, non-archived job's own comments (the exact
// array the job drawer's Comments panel already reads and writes — no
// separate data model, no new sync path) into one combined, newest-first
// feed. "Visible" reuses isJobVisibleToMe() — the same Members-based rule
// governing everything else, so this never shows a comment on a job
// someone isn't otherwise allowed to see. Archived jobs drop out
// entirely (not just capped/hidden-by-default) per Karl's own call —
// same lifecycle boundary "archived" already means everywhere else in
// this app.
interface HomeJobChatRow {
  job: Job;
  comment: any;
}
function buildHomeJobChatFeed(): HomeJobChatRow[] {
  const rows: HomeJobChatRow[] = [];
  jobs.forEach(function (job) {
    if (job.archived) return;
    if (!isJobVisibleToMe(job)) return;
    ((job.comments as any[]) || []).forEach(function (c) { rows.push({ job: job, comment: c }); });
  });
  rows.sort(function (a, b) { return (b.comment.when || 0) - (a.comment.when || 0); });
  return rows;
}

function renderHomeJobChatComposeOptions(): void {
  const select = document.getElementById('homeJobChatJobPicker') as HTMLSelectElement | null;
  if (!select) return;
  const prevValue = select.value;
  const visibleJobs = jobs.filter(function (j) { return !j.archived && isJobVisibleToMe(j); })
    .slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
  // Leading blank placeholder — without it the <select> always comes up
  // with some real job pre-selected (whichever sorted first), making it
  // easy to post a message to the wrong job's chat without ever having
  // chosen one. Left selected (falls through the "re-select prevValue"
  // check below) until the user actually picks a job.
  select.innerHTML = '<option value="">Select a job&hellip;</option>' + visibleJobs.map(function (j) {
    return '<option value="' + j.id + '">' + escapeHtml(j.name) + '</option>';
  }).join('');
  // Re-selects whatever was picked before this refresh (a new comment
  // arriving elsewhere shouldn't reset who you're about to message) —
  // falls back to the placeholder otherwise.
  if (visibleJobs.some(function (j) { return j.id === prevValue; })) select.value = prevValue;
  updateHomeJobChatComposeState();
}

// Keeps the Post button disabled until a real job is chosen — see the
// placeholder option's own comment above for why. Wired as the select's
// onchange in index.html, and called after every options refresh above so
// it's also correct immediately after a re-render.
function updateHomeJobChatComposeState(): void {
  const select = document.getElementById('homeJobChatJobPicker') as HTMLSelectElement | null;
  const postBtn = document.getElementById('homeJobChatPostBtn') as HTMLButtonElement | null;
  if (!select || !postBtn) return;
  postBtn.disabled = !select.value;
}

// Same shared shape the drawer's own comment panel uses
// (job-comment-item.tsx's buildJobCommentItemProps() in job-comments.ts)
// plus the jobName/jobColor/onOpenJob fields that component leaves
// undefined there — this feed spans every visible job, so it's the one
// that needs the .job-chat-source chip naming which job each item is.
// Reply UI uses its own "home-" id prefix
// (toggleHomeReplyBox()/addHomeJobReply(), not toggleReplyBox()/
// addJobReply()) because the drawer's comment list and this feed can
// both be present in the DOM at once (tab panels stay mounted, just
// hidden) — sharing ids would mean duplicate ids on the page and
// document.getElementById() picking whichever one happened to come
// first, not necessarily the one actually clicked.
function buildHomeJobChatItemProps(job: Job, c: any): JobChatItemProps {
  const replies = (c.replies || []).slice().sort(function (a: any, b: any) { return (a.when || 0) - (b.when || 0); });
  const replyProps: JobChatReply[] = replies.map(function (r: any) {
    return {
      replyKey: r.id,
      author: r.author || 'Someone',
      whenLabel: formatCommentWhen(r.when),
      text: r.text,
      onDelete: () => deleteJobReply(job.id, c.id, r.id),
    };
  });

  return {
    itemKey: c.id,
    jobName: job.name,
    jobColor: job.color || '#3949ab',
    important: !!c.important,
    author: c.author || 'Someone',
    whenLabel: formatCommentWhen(c.when),
    text: c.text,
    replies: replyProps,
    replyRowId: 'home-reply-row-' + c.id,
    replyTextareaId: 'home-reply-ta-' + c.id,
    onOpenJob: () => editJob(job.id),
    onDeleteComment: () => deleteJobComment(job.id, c.id),
    onToggleReply: (e: MouseEvent) => toggleHomeReplyBox(c.id, e),
    onReplyKeyDown: (e: KeyboardEvent) => handleHomeReplyKey(e, job.id, c.id),
    onPostReply: () => addHomeJobReply(job.id, c.id),
  };
}

// The feed shows the newest messages only; "Show older messages" adds
// another page. Rendering every comment on every job (8,000+ on a large
// project) on each update froze the page for over half a second.
const HOME_JOB_CHAT_PAGE = 100;
let homeJobChatLimit = HOME_JOB_CHAT_PAGE;

function renderHomeJobChat(): void {
  const listEl = document.getElementById('homeJobChatList');
  if (!listEl) return;
  renderHomeJobChatComposeOptions();
  const rows = buildHomeJobChatFeed();
  const shown = rows.slice(0, homeJobChatLimit);
  renderJobCommentFeedInto(listEl, shown.map(function (row) { return buildHomeJobChatItemProps(row.job, row.comment); }),
    rows.length - shown.length, function () { homeJobChatLimit += HOME_JOB_CHAT_PAGE; renderHomeJobChat(); });
  applyPermissionGating(); // rebuilt on every feed refresh, outside renderAll()'s own sweep
}

function postHomeJobChatComment(): void {
  const select = document.getElementById('homeJobChatJobPicker') as HTMLSelectElement | null;
  const input = document.getElementById('homeJobChatInput') as HTMLTextAreaElement | null;
  if (!select || !input || !select.value) return;
  const posted = postJobComment(select.value, input.value, false);
  if (posted) input.value = '';
}

// home-reply-row-/home-reply-ta- prefixed variants of toggleReplyBox()/
// addJobReply() above — see buildHomeJobChatItemProps()'s own comment for
// why this feed can't just reuse those ids directly. The actual "post a
// reply" logic is still the one shared postJobReply() helper.
function toggleHomeReplyBox(commentId: string, event?: Event): void {
  if (event) event.stopPropagation();
  const row = document.getElementById('home-reply-row-' + commentId) as HTMLElement | null;
  if (!row) return;
  const isOpen = row.style.display === 'flex';
  document.querySelectorAll('#homeJobChatList .job-comment-reply-input-row').forEach(function (r) { (r as HTMLElement).style.display = 'none'; });
  if (!isOpen) {
    row.style.display = 'flex';
    const ta = document.getElementById('home-reply-ta-' + commentId);
    if (ta) ta.focus();
  }
}

function addHomeJobReply(jobId: string, commentId: string): void {
  const ta = document.getElementById('home-reply-ta-' + commentId) as HTMLTextAreaElement | null;
  const posted = postJobReply(jobId, commentId, ta ? ta.value : false);
  if (posted && ta) ta.value = '';
}

function handleHomeReplyKey(event: KeyboardEvent, jobId: string, commentId: string): void {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    addHomeJobReply(jobId, commentId);
  }
}

function renderHomeDashboard(): void {
  const panel = document.getElementById('panel-home');
  if (!panel) return;
  // Keeps .home-grid's own inline column widths (see
  // applyHomeReflowTracks()) in sync on every Home render, not just when
  // actually expanding/collapsing a widget — critically including the
  // very FIRST render, before any expand click has ever happened. Without
  // this, that first click transitions from the plain CSS default
  // (1fr 0.8fr 1fr, a stylesheet rule, not an inline style) straight to
  // the computed pixel widths applyHomeReflowTracks() uses — grid track
  // lists can only animate smoothly between two values of the SAME kind
  // (fr<->fr or px<->px), so that fr->px jump has no valid interpolation
  // path and Chrome falls back to snapping partway through the duration
  // instead of animating (verified against an isolated repro — Karl's
  // own "I just lost the transition" report). Establishing a pixel
  // baseline here means every later transition, including that first
  // one, is px->px.
  applyHomeReflowTracks();
  const checklistRows = buildMyChecklistRows();
  const overdueRows = buildHomeOverdueRows();
  const greetingEl = document.getElementById('homeGreeting');
  if (greetingEl) greetingEl.innerHTML = renderHomeGreeting();
  drawHomeAreas();
  const checklistBody = document.getElementById('homeChecklistBody');
  if (checklistBody) {
    const checklistExpanded = homeExpandedWidgetId === 'checklist';
    renderHomeChecklistWidgetInto(checklistBody, {
      rows: buildHomeChecklistRowProps(checklistRows, checklistExpanded),
      expanded: checklistExpanded,
      moreCount: checklistExpanded ? 0 : Math.max(0, checklistRows.length - 6),
      onShowMore: function () { switchTabMorphed('checklist'); },
    });
  }
  const overdueBody = document.getElementById('homeOverdueBody');
  if (overdueBody) {
    if (homeExpandedWidgetId === 'calendar') renderHomeCalendarExpandedInto(overdueBody, overdueRows);
    else renderHomeOverdueWidgetCompactInto(overdueBody, overdueRows);
  }
  if (document.getElementById('homeStageBody')) {
    renderHomeWorkflowMiniBoard();
    if (homeExpandedWidgetId === 'board') renderHomeWorkflowExpandedBoard();
  }
  const todayBody = document.getElementById('homeTodayBody');
  const todayWidgetEl = document.getElementById('homeWidgetToday');
  if (todayBody) {
    const ganttExpanded = homeExpandedWidgetId === 'gantt';
    const windowDays = ganttExpanded ? 13 : HOME_MINI_GANTT_WINDOW_DAYS;
    if (todayWidgetEl) todayWidgetEl.style.setProperty('--home-gantt-days', String(windowDays));
    let rows: HomeScheduleRow[];
    if (ganttExpanded) {
      const todayMidnight = new Date(new Date().toDateString());
      const half = Math.floor(windowDays / 2);
      const windowStart = new Date(todayMidnight.getTime() - half * 86400000);
      const windowEnd = new Date(windowStart.getTime() + windowDays * 86400000);
      rows = buildHomeUpcomingScheduleRows(windowStart, windowEnd);
    } else {
      rows = buildHomeTodayScheduleRows();
    }
    renderHomeTodayScheduleWidgetInto(todayBody, rows, windowDays, ganttExpanded ? 'Nothing scheduled in this window.' : undefined);
  }
  renderHomeJobChat();
  applyPermissionGating();
}

// A top-level call, run once when this module loads (see
// onPanelResize()'s own comment in src/utils/ui.ts).
onPanelResize('panel-home', renderHomeWorkflowMiniBoard, 200);

export {
  getActiveTab,
  switchTabMorphed,
  homeWidgetGoTo,
  clearHomeTabMorphNames,
  switchTab,
  toggleJobRail,
  setMobileView,
  applyHomeReflowTracks,
  toggleHomeWidgetExpand,
  buildHomeOverdueRows,
  computeColumnStalledFloors,
  buildHomeStalledRows,
  buildHomeStageSummary,
  buildHomeTodayScheduleRows,
  buildHomeUpcomingScheduleRows,
  buildHomeGanttUnclosedRows,
  renderHomeGreeting,
  getDismissedHomeWidgetAlerts,
  isHomeWidgetAlertDismissed,
  dismissHomeWidgetAlert,
  renderHomeWorkflowMiniBoard,
  renderHomeWorkflowExpandedBoard,
  buildHomeJobChatFeed,
  renderHomeJobChatComposeOptions,
  renderHomeJobChat,
  postHomeJobChatComment,
  updateHomeJobChatComposeState,
  toggleHomeReplyBox,
  addHomeJobReply,
  handleHomeReplyKey,
  renderHomeDashboard,
};

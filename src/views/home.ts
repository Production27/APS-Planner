// The app shell's page switching (getActiveTab/switchTabMorphed/switchTab/
// toggleJobRail/setMobileView): switchTab() is what every page button,
// area button and the TeamSync logo ultimately call. Home itself (how a
// job runs at APS, Karl 2026-12-14) is drawn by src/app/home-guide.ts; Job
// Chat, which used to be a Home widget, opens in the left rail
// (src/views/job-chat.ts).
//
// Also here: the data builders Board and Reports share
// (buildHomeOverdueRows/computeColumnStalledFloors/buildHomeStalledRows/
// buildHomeStageSummary). They kept their "Home" names from when the Home
// widgets were their first users; the widgets are gone, the builders are not.
//
// DEFAULT_STALLED_AFTER_DAYS is read here and in board.ts's
// setColumnStalledThreshold() (src/core/constants.ts).
import type { BoardCard, Job } from '../core/types';
import { findJob, getJobPhases, getPhaseSubUnits } from '../core/models';
import { renderJobListIfStale } from './job-list';
import { showBunkOrganizer } from '../app/bunk-organizer';
import { showBuilt } from '../app/built';
import { showCutToday, showCutSaws } from '../app/cut-today';
import { showDesignToday } from '../app/design-today';
import { showPanelDeliver } from '../app/panel-lists';
import { showPanelToday } from '../app/panel-today';
import { syncAreaToTab, pageName } from '../app/areas';
import { leaveHome, drawHomeGuide, showHomeGuide } from '../app/home-guide';
import { showStep, stepPageTitle } from '../app/step-home';
import { toIsoDate } from '../utils/date';
import { renderGantt, setupScrollSync } from './gantt';
import { renderCalendar, initCalendarDragHandlers } from './calendar';
import { renderBoard } from './board';
import { renderMyChecklist } from './checklist';
import { sendPresenceUpdate } from '../sync/presence';
import { renderReports } from './reports';
import { realTasks, validDate } from '../app/export';
import { setRail, railShowing } from './job-chat';

// Ambient globals this file shares verbatim with other src/ files
// (BOARD_COLUMNS, jobs, activeProjectId, applyPermissionGating(), etc.)
// are declared once in src/shared-globals.d.ts, not repeated here.
declare global {
  function cancelEdit(): void;
  // Loose `any` shapes kept from when the Home widgets laid out Calendar
  // bars: TypeScript merges every file's ambient declarations of the same
  // function, and gantt.ts/calendar.ts typecheck against these loose
  // overloads alongside their own stricter ones.
  function getVisibleJobs(): any[];
  function buildCalendarJobRows(jobsArr: any[]): any[];
  function jumpToLinkedJobReference(job: any): void;
}

// Reads whichever tab is currently showing straight off the DOM (the one
// source of truth switchTab() itself already maintains via
// .tab-panel.active) instead of tracking a second copy of that state.
function getActiveTab(): string {
  const active = document.querySelector('.tab-panel.active');
  return active ? active.id.replace('panel-', '') : 'home';
}

// The page buttons, area buttons and the logo route through this. Clicking
// the page you're already ON goes Home instead of doing nothing (Karl:
// "turn off the tab you're in"); the TeamSync logo is the other way Home.
function switchTabMorphed(targetTab: string): void {
  const fromTab = getActiveTab();
  if (fromTab === targetTab) {
    if (targetTab !== 'home') switchTab('home');
    return;
  }
  switchTab(targetTab);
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
  // APS area's page ("Cut · Saws", src/app/areas.ts pageName()). Home has no page button of its own;
  // a step's page with no area (Bid, Sold, Billing, src/app/step-home.ts) shows the step's name.
  const pageTitle = document.getElementById('appNavPage');
  if (pageTitle) {
    if (tab === 'home') pageTitle.textContent = 'Home';
    else if (tab === 'step') pageTitle.textContent = stepPageTitle();
    else if (tabBtn) pageTitle.textContent = pageName(tab, tabBtn.title);
  }
  const panel = document.getElementById('panel-' + tab);
  if (!panel) { switchTab('home'); return; }   // a page that is no longer there
  panel.classList.add('active');
  if (tab !== 'home') leaveHome();
  if (tab === 'home') { showHomeGuide(); }
  else if (tab === 'step') { showStep(); }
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

// The ☰ (#jobRailToggleBtn) at the top of the grey column: widens the left
// rail to show the job list, or closes it. Job Chat's button under it opens
// the same rail with the chat instead (src/views/job-chat.ts); the two are
// never open at once. Independent of which page is shown.
function toggleJobRail(): void {
  setRail(railShowing() === 'jobs' ? null : 'jobs');
  if (railShowing() === 'jobs') renderJobListIfStale();
}

// Phones show one view full-screen at a time: the job list ('jobs', the
// default), Job Chat ('jobchat'), Home, or a page (see the
// body[data-mobile-view] rules under @media (max-width:480px)).
// Tapping whichever view is ALREADY active goes to Home instead of
// re-selecting it — same "turn off the tab you're in" gesture
// switchTabMorphed() uses on desktop.
function setMobileView(view: string): void {
  if (view === document.body.dataset.mobileView && view !== 'home') view = 'home';
  document.body.dataset.mobileView = view;
  if (view === 'jobs') renderJobListIfStale();
  if (view === 'jobchat') setRail('chat');
  if (view === 'calendar') {
    // Week view's 7-day hourly grid is a wide multi-column timeline, the
    // same category of problem the Gantt chart has — not mobile-ready, so
    // month/day are the only views offered here (the toggle to reach week
    // is hidden too, see .calendar-view-toggle-wrap). Day mode is fine on
    // mobile, so it's left alone if that's already where the user was.
    if (calendarViewMode === 'week') calendarViewMode = 'month';
  }
  if (view !== 'jobs' && view !== 'jobchat') switchTab(view);
  else leaveHome();
  // switchTab() marks the matching page button; Jobs and Job Chat have no
  // panel of their own, so mark the strip here for every view.
  document.querySelectorAll('#appNavNotch .nav-tab').forEach(function (b) {
    const on = (b as HTMLElement).dataset.tab === view;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

// ===== DATA BUILDERS shared with Board and Reports =====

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
    // Splits the "due soon" half into its own today/later tiers — unused
    // by anything that only cares about isOverdue.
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
// buildHomeStalledRows() below (the Board's workflow strip counts) and
// board.ts's card badges, so the two never disagree about which cards
// actually count.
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

// Home (Karl, 2026-12-14): the map of how a job runs at APS, drawn by src/app/home-guide.ts.
// renderAll() and a few Board settings call this; it redraws whether or
// not Home is shown, so Home is right the moment it is opened.
function renderHomeDashboard(): void {
  drawHomeGuide();
}

export {
  getActiveTab,
  switchTabMorphed,
  switchTab,
  toggleJobRail,
  setMobileView,
  buildHomeOverdueRows,
  computeColumnStalledFloors,
  buildHomeStalledRows,
  buildHomeStageSummary,
  renderHomeDashboard,
};

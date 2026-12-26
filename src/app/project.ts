// Project management: the two-fixed-project bootstrap/migration, loading
// and saving the whole `projects` map, switchProject() (the single
// highest-blast-radius function in the app — it touches every view's own
// close/flush logic on every switch, for every user),
// renderAll()/applyPermissionGating(), the per-field save wrappers, and
// the cross-project job-link data model. switchProject()'s own
// flush-before-switch/fail-closed/scope-restriction guards and the
// linked-job data model are covered by tests/unit-project.spec.js.
import type { Job, Project } from '../core/types';
import { genId, safeJsonParse } from '../utils/id';
import { noteMyEdit } from './notifications';
import { showToast, isPanelActive } from '../utils/ui';
import { toBoardColor } from '../utils/color';
import { hasMinTier } from '../auth/permissions';
import {
  queueSharedSync, flushPendingRoomPush, pushBoardColumnsToShared,
  pushWorkflowItemsToShared, pushFieldOptionsToShared, pushHeaderToShared, logActivity,
} from '../sync/outbound';
import { serverCopy } from '../sync/server-copy';
import { sendPresenceUpdate } from '../sync/presence';
import { renderGantt } from '../views/gantt';
import { ensureCalendarEventIds } from '../views/calendar-events';
import { closeCalendarEventModal } from '../views/calendar-event-form';
import { renderCalendar } from '../views/calendar';
import { closeCardModal } from '../views/board-card-form';
import { renderBoard } from '../views/board';
import { renderJobList, updateJobCount } from '../views/job-list';
import { renderMyChecklist, ensureCardChecklists } from '../views/checklist';
import { renderHomeDashboard } from '../views/home';
import { renderJobChatIfShown } from '../views/job-chat';
import { cancelEdit, editJob } from '../views/job-form';
import { applyThemeColor, applyProjectBgVisual, getSavedThemeColor, normalizeThemeColor, DEFAULT_THEME_COLOR } from './theme';
import { ensureCardIds, ensureJobTasksMatchColumns, ensureJobHasCards, migrateOrphanedCards, ensureJobAndTaskIds, syncCardColumns } from '../core/jobs';
import { renderActivityLogSidebar } from './activity-log';
import { DEFAULT_JOBS } from './seed-data';
import { tidy } from '../sync/tidy';
import { renderReportsIfActive } from '../views/reports';
import { readIdbProjects, writeIdbProjects, mayKeepLocally } from './local-store';
import { commitPendingUndo } from './undo';
import { ensureProgressLoaded } from './progress';
import { refreshStagePages, refreshVisibleStage } from './stage-today';
import { isBusyEditing } from '../sync/connection';
import { DEFAULT_BOARD_COLUMNS } from '../core/constants';

// ===== PROJECT MANAGEMENT =====
export const PROJECTS_KEY = 'aps-planner:projects-v2';
// When the localStorage copy under PROJECTS_KEY was written (see
// src/app/local-store.ts): startup compares it with the IndexedDB copy's.
export const PROJECTS_SAVED_AT_KEY = 'aps-planner:projects-v2-saved-at';
export const ACTIVE_PROJECT_KEY = 'aps-planner:active-project-v2';

// True for the remainder of this page load once migrateFromLegacy() below
// has fabricated a brand-new local project from DEFAULT_JOBS (a genuinely
// new install/browser, nothing synced yet) — src/app/boot.ts's init()
// reads this right after calling enforceFixedProjectSet() to decide
// whether to show the "setting things up" overlay. freshLocalSeedProjectIds
// is the same idea per-project-id (both fixed projects can independently
// be a fresh seed) — enforceFixedProjectSet() reads it. Real module-owned
// exports now (moved out of index.html) — boot.ts's read of
// freshLocalSeed is the only OTHER file involved, so freshLocalSeed gets
// a src/shared-globals.d.ts entry; freshLocalSeedProjectIds has no
// outside readers and needs none.
export let freshLocalSeed = false;
export const freshLocalSeedProjectIds: string[] = [];

export function migrateFromLegacy(): void {
  const oldTasks = localStorage.getItem('gantt_jobs_v4');
  const oldColumns = localStorage.getItem('gantt_board_columns_v1');
  const oldCards = localStorage.getItem('gantt_board_cards_v1');
  const oldFields = localStorage.getItem('gantt_board_field_options_v1');
  const oldTitle = localStorage.getItem('gantt_header_title_v2');
  const oldSub = localStorage.getItem('gantt_header_subtitle_v2');
  // Old shape was {c1,c2} (a header gradient) — c2 was the lighter/more
  // visible of the two, closest to what's now a single theme color.
  const oldThemeRaw = localStorage.getItem('gantt_header_theme_v1');
  const oldTheme = oldThemeRaw ? (function () { try { const t = JSON.parse(oldThemeRaw); return t.c2 || t.c1 || null; } catch (e) { return null; } })() : null;
  const oldBg = localStorage.getItem('gantt_header_bg_photo_v1');
  const oldBoardBg = localStorage.getItem('gantt_board_bg_photo_v1');

  const defaultId = 'project-' + Date.now();
  let jobList: Job[] = [];
  if (oldTasks) {
    const parsed = JSON.parse(oldTasks);
    parsed.forEach(function (t: any) {
      jobList.push({
        id: genId(),
        name: t.job || 'Untitled Job',
        color: t.color || '#3949ab',
        archived: t.archived || false,
        notes: t.notes || '',
        tasks: [{
          id: t.id || genId(),
          name: t.job || 'Task',
          start: t.start,
          finish: t.finish,
          notes: t.notes || '',
          order: 0,
        }],
      });
    });
  } else {
    jobList = JSON.parse(JSON.stringify(DEFAULT_JOBS));
  }

  const project = {
    id: defaultId,
    name: oldTitle || 'Default Project',
    jobs: jobList,
    boardColumns: (oldColumns && JSON.parse(oldColumns).length) ? JSON.parse(oldColumns) : JSON.parse(JSON.stringify(DEFAULT_BOARD_COLUMNS)),
    boardCards: oldCards ? JSON.parse(oldCards) : [],
    fieldOptions: oldFields ? JSON.parse(oldFields) : {
      pm: [], foreman: [],
      jobType: ['New Home', 'Remodel', 'Commercial', 'Addition', 'Service Call'],
      timeframe: ['This Week', 'Next Week', 'This Month', 'This Quarter'],
      incentivePeriod: ['Q1', 'Q2', 'Q3', 'Q4'],
    },
    header: {
      title: oldTitle || 'TeamSync',
      subtitle: oldSub || '',
      theme: oldTheme || DEFAULT_THEME_COLOR,
      bgPhoto: oldBg || null,
      boardBgPhoto: oldBoardBg || null,
    },
  };
  projects[defaultId] = project as unknown as Project;
  activeProjectId = defaultId;
  saveProjects();
  localStorage.setItem(ACTIVE_PROJECT_KEY, defaultId);

  if (!oldTasks && !oldColumns && !oldCards && !oldFields && !oldTitle && !oldSub && !oldTheme && !oldBg && !oldBoardBg) {
    freshLocalSeed = true;
    freshLocalSeedProjectIds.push(defaultId);
  }
}

// The newest local copy's text: IndexedDB's, or localStorage's when that
// one is newer (written on a page close the IndexedDB write didn't finish)
// or IndexedDB has none yet (the first load after this moved there).
export async function readLocalProjectsText(): Promise<string | null> {
  const idb = await readIdbProjects();
  let lsText: string | null = null, lsAt = 0;
  try { lsText = localStorage.getItem(PROJECTS_KEY); lsAt = Number(localStorage.getItem(PROJECTS_SAVED_AT_KEY)) || 0; } catch (e) { /* unavailable */ }
  if (idb && (!lsText || idb.savedAt >= lsAt)) return idb.text;
  return lsText;
}

// savedText: the local copy as read by readLocalProjectsText() at boot.
// Omitted, it falls back to localStorage alone.
export function loadProjects(savedText?: string | null): void {
  const saved = savedText !== undefined ? savedText : localStorage.getItem(PROJECTS_KEY);
  const active = localStorage.getItem(ACTIVE_PROJECT_KEY);
  // safeJsonParse(saved, null) — a corrupted PROJECTS_KEY value used to
  // throw here uncaught, halting the whole script before init() finishes
  // and leaving a blank page with no error shown. Falls back to the same
  // migrateFromLegacy() path already used for "nothing saved yet" rather
  // than a corrupted save being any worse than a fresh install.
  const parsed = saved ? safeJsonParse(saved, null) : null;
  if (parsed) {
    projects = parsed;
    activeProjectId = active && projects[active] ? active : Object.keys(projects)[0];
  } else {
    migrateFromLegacy();
  }
}

// The local copy is written at most once per SAVE_PROJECTS_DELAY_MS
// rather than on every call. It's a full JSON.stringify + storage write
// of every project (every job, archived ones included), and it ran
// on every edit and every incoming teammate change: about half of each
// incoming change's cost at 250 jobs. The server is the source of truth;
// this copy only exists for instant startup and offline viewing, so a
// fraction of a second's delay costs nothing. flushPendingSync() (see
// outbound.ts) writes it immediately when the page is hidden or closed,
// so a reload never loses an edit.
const SAVE_PROJECTS_DELAY_MS = 400;
let saveProjectsTimer: ReturnType<typeof setTimeout> | null = null;
let localCacheFullWarned = false;

export function saveProjects(): void {
  if (saveProjectsTimer === null) saveProjectsTimer = setTimeout(flushProjectsToLocalCache, SAVE_PROJECTS_DELAY_MS);
}

// Writes the local copy to IndexedDB (see src/app/local-store.ts). Also
// to localStorage when IndexedDB is unavailable, and on a page close
// (closing: true), where the browser may not let an IndexedDB write
// finish. A successful IndexedDB write removes an older localStorage copy
// to free that space.
let idbUsable: boolean | null = null;
export function flushProjectsToLocalCache(opts?: { closing?: boolean }): void {
  if (saveProjectsTimer !== null) { clearTimeout(saveProjectsTimer); saveProjectsTimer = null; }
  if (!mayKeepLocally()) return;
  try { localStorage.setItem(ACTIVE_PROJECT_KEY, activeProjectId as string); } catch (e) { /* see below */ }
  const text = JSON.stringify(projects);
  const savedAt = Date.now();
  if (idbUsable !== false) {
    writeIdbProjects({ text: text, savedAt: savedAt }).then(function (ok) {
      if (ok) {
        idbUsable = true;
        try {
          if (localStorage.getItem(PROJECTS_KEY) !== null && (Number(localStorage.getItem(PROJECTS_SAVED_AT_KEY)) || 0) <= savedAt) {
            localStorage.removeItem(PROJECTS_KEY);
            localStorage.removeItem(PROJECTS_SAVED_AT_KEY);
          }
        } catch (e) { /* storage unavailable */ }
      } else {
        idbUsable = false;
        writeLocalStorageCopy(text, savedAt);
      }
    });
  }
  if (opts && opts.closing || idbUsable === false) writeLocalStorageCopy(text, savedAt);
}

// Browsers cap localStorage at about 5 MB per site, which a large company's
// data (roughly 600+ jobs) outgrows. When the copy doesn't fit, drop it
// instead of throwing. Throwing used to abort whatever edit or incoming
// change triggered the save, partway through. Leaving an older copy
// behind would be worse: the failed write keeps the previous value.
function writeLocalStorageCopy(text: string, savedAt: number): void {
  try {
    localStorage.setItem(PROJECTS_KEY, text);
    localStorage.setItem(PROJECTS_SAVED_AT_KEY, String(savedAt));
  } catch (err) {
    try { localStorage.removeItem(PROJECTS_KEY); localStorage.removeItem(PROJECTS_SAVED_AT_KEY); } catch (e) { /* storage unavailable */ }
    if (!localCacheFullWarned) {
      localCacheFullWarned = true;
      console.warn('Local copy of project data skipped in localStorage (too large); the server copy is unaffected', err);
    }
  }
}

// The live arrays (jobs, boardCards, BOARD_COLUMNS, ...) and the active
// project's own fields are the same data; views sometimes replace a live
// array before saving. These two bring one in line with the other.
let shownProjectId: string | null = null;
let shownSubtitle = '';
export function alignActiveProject(): void {
  const p = getActiveProject();
  if (!p || shownProjectId !== activeProjectId) return;
  p.jobs = jobs; p.boardCards = boardCards; p.calendarEvents = calendarEvents;
  p.boardColumns = BOARD_COLUMNS; p.workflowItems = WORKFLOW_ITEMS; p.fieldOptions = fieldOptions;
}
// After a change from someone else: the next save reads the live arrays
// and the header off the page, so they must not stay old, even while the
// redraw itself waits for a form or drag to finish.
export function showLiveArrays(): void {
  const p = getActiveProject();
  if (!p) return;
  shownProjectId = activeProjectId;
  jobs = p.jobs = p.jobs || [];
  boardCards = p.boardCards = p.boardCards || [];
  calendarEvents = p.calendarEvents = p.calendarEvents || [];
  if (p.boardColumns) BOARD_COLUMNS = p.boardColumns;
  // Old palette colors move onto the Trello palette (see toBoardColor()).
  BOARD_COLUMNS.forEach(function (col) { if (col.color) col.color = toBoardColor(col.color); });
  WORKFLOW_ITEMS = p.workflowItems = p.workflowItems || [];
  // Workflow items share the columns' palette (their lanes are tinted
  // from it), so older colors move over the same way.
  WORKFLOW_ITEMS.forEach(function (item) { if (item.color) item.color = toBoardColor(item.color) as string; });
  fieldOptions = p.fieldOptions = p.fieldOptions || {};
  document.getElementById('headerTitle')!.textContent = p.header.title || 'TeamSync';
  const subtitle = document.getElementById('headerSubtitle')!;
  if (document.activeElement !== subtitle || subtitle.textContent === shownSubtitle) subtitle.textContent = shownSubtitle = p.header.subtitle || '';
  if (p.header.theme) localStorage.setItem('gantt_theme_color_v1', normalizeThemeColor(p.header.theme));
}

export function getActiveProject(): Project {
  return projects[activeProjectId as string];
}

export function switchProject(projectId: string): void {
  if (!projects[projectId] || projectId === activeProjectId) return;
  // Fail closed, not open, until the account's real tier/project assignment
  // is actually known — right after a page load/refresh, currentAssignedProjectId
  // still holds its default null (indistinguishable from "confirmed
  // unrestricted") until fetchRoomToken()'s first response comes back, which
  // would otherwise let a switch through during that brief window every time.
  if (!roleConfirmed) {
    showToast('Still confirming your account — try again in a moment', 'info');
    return;
  }
  // Below-Admin tiers can be restricted to one project (see
  // currentAssignedProjectId/enforceProjectScopeForRole()) — this is the
  // single choke point both switchProject() call sites go through
  // (toggleProject()'s button and jumpToLinkedJobReference()'s cross-project
  // link jump), so gating it here covers both without touching either caller.
  if (currentUserRole !== 'admin' && currentAssignedProjectId && projectId !== currentAssignedProjectId) {
    showToast("You're restricted to one project — ask an admin to change your assignment", 'error');
    return;
  }
  leaveActiveProject();
  activeProjectId = projectId;
  saveProjects();
  loadActiveProjectData();
  renderAll();
  const sidebar = document.getElementById('activitySidebar');
  if (sidebar && !sidebar.classList.contains('collapsed')) {
    renderActivityLogSidebar();
  }
  logActivity('switched to project "' + projects[projectId].name + '"');
  showToast('Switched to "' + projects[projectId].name + '"', 'success');
  sendPresenceUpdate();
}

// Everything that has to happen before activeProjectId changes, whatever
// the reason: a switch by hand, an admin reassigning this account, or the
// project being removed by someone else.
export function leaveActiveProject(): void {
  // The job/card/event forms hold IDs scoped to the OLD project's data —
  // left open across a project switch, autoSaveJobForm() would find no
  // matching job in the new project's array and (since a form with a name
  // typed in it materializes as a new job once autosave can't find the one
  // it thinks it's editing) could create a stray duplicate job in the WRONG
  // project. cancelEdit() flushes any pending edit to the OLD project
  // first (still correct while it's still the active one) before closing.
  cancelEdit();
  closeCardModal();
  closeCalendarEventModal();
  // Every undo acts on the active project's arrays — finalize it before
  // they're swapped out (see src/app/undo.ts).
  commitPendingUndo();
  // Send what those flushes saved now, while the live arrays are still the
  // old project's.
  flushPendingRoomPush();
  // The old project's job id (or column id — a project's BOARD_COLUMNS
  // are its own) means nothing in the new one — see ganttFocusedJobId/
  // ganttFocusedTaskColumnId/buildVisibleTaskRows(). Same reasoning for
  // the "view as member" preview — see viewAsUsername/isJobVisibleToMe().
  ganttFocusedJobId = null;
  ganttFocusedTaskColumnId = null;
  viewAsUsername = null;
  viewAsRole = null;
}

// Forces activeProjectId onto a restricted account's assigned project — a
// silent boot-time/reconnect correction, not a user-initiated switch, so it
// deliberately does NOT call switchProject() (which fires activity-log/
// toast/presence side effects appropriate for a deliberate click, not for
// this). Called from fetchRoomToken() (role/project assignment may arrive
// or change on any reconnect, not just first load) and again once the first
// real room snapshot lands, since fetchRoomToken() resolves before that
// snapshot arrives and `projects` may still only reflect stale localStorage
// at the point this first runs.
export function enforceProjectScopeForRole(): void {
  if (currentUserRole === 'admin' || !currentAssignedProjectId) return;
  if (!projects[currentAssignedProjectId]) return; // assigned project not loaded/known yet — fail open, not crash
  if (activeProjectId !== currentAssignedProjectId) {
    // An admin may reassign this account while it's mid-edit.
    if (shownProjectId === activeProjectId) leaveActiveProject();
    activeProjectId = currentAssignedProjectId;
    saveProjects();
    loadActiveProjectData();
    renderAll();
  }
}

// ===== AT LEAST ONE PROJECT =====
// Admins add, rename and archive projects in the Projects window
// (src/app/projects-admin.ts, roadmap A1). This only makes sure there is
// one: an empty room (a brand-new install) gets a single starter project.
// It never renames an existing project. Returns the ids of any project it
// created, so the caller can push just those to the shared room.
export const STARTER_PROJECT_NAME = 'Main project';

// Archived projects stay in the room (nothing is deleted) but drop out of
// the project list, notifications and the user-admin project picker.
export function isProjectArchived(p: Project | undefined): boolean {
  return !!(p && p.header && p.header.archived);
}
export function activeProjectIds(): string[] {
  return Object.keys(projects).filter(function (id) { return !isProjectArchived(projects[id]); });
}

// Deterministic, not Date.now()-based: two browsers racing to bootstrap a
// genuinely empty shared room (see bootstrapFirstSnapshot() in
// src/sync/inbound.ts) each independently fabricate this project locally
// before pushing it. If the id were time-based, the two would almost never
// match, and the worker's ensureProject() (no dedup-by-name) would create
// two separate stored projects with the same name. A deterministic id
// means both racers compute the SAME id, so the second push just updates
// the project the first one already created instead of duplicating it.
export function slugifyFixedProjectName(name: string): string {
  return 'project-fixed-' + name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '');
}

export function enforceFixedProjectSet(): string[] {
  const changedIds: string[] = [];
  if (Object.keys(projects).length >= 1) return changedIds;

  function makeProject(id: string, name: string): Project {
    const p: Project & { jobs: Job[] } = {
      id: id,
      name: name,
      jobs: JSON.parse(JSON.stringify(DEFAULT_JOBS)),
      boardColumns: JSON.parse(JSON.stringify(DEFAULT_BOARD_COLUMNS)),
      boardCards: [],
      deletedIds: {},
      fieldOptions: {
        pm: [], foreman: [],
        jobType: ['New Home', 'Remodel', 'Commercial', 'Addition', 'Service Call'],
        timeframe: ['This Week', 'Next Week', 'This Month', 'This Quarter'],
        incentivePeriod: ['Q1', 'Q2', 'Q3', 'Q4'],
      },
      header: { title: name, subtitle: '', theme: DEFAULT_THEME_COLOR, bgPhoto: null, boardBgPhoto: null },
    };
    p.jobs.forEach(function (j) { if (!j.notes) j.notes = ''; });
    return p;
  }

  {
    const name = STARTER_PROJECT_NAME;
    const id = slugifyFixedProjectName(name);
    projects[id] = makeProject(id, name);
    if (!activeProjectId) activeProjectId = id;
    // This id is just as much a locally-fabricated placeholder as the one
    // migrateFromLegacy() creates — same reasoning applies (see the
    // freshLocalSeedProjectIds comment above), or setupRoomSync's
    // "is this browser's whole local project set just fake starter
    // content" check silently never fires for whichever placeholder was
    // created here instead of there.
    if (freshLocalSeed) freshLocalSeedProjectIds.push(id);
    changedIds.push(id);
  }

  if (changedIds.length) saveProjects();
  return changedIds;
}

export function loadActiveProjectData(): void {
  const p = getActiveProject();
  if (!p) return;
  if (p.tasks && !p.jobs) {
    const converted: Job[] = p.jobs = [];
    (p.tasks as any[]).forEach(function (t) {
      converted.push({
        id: genId(),
        name: t.job || 'Untitled',
        color: t.color || '#3949ab',
        archived: t.archived || false,
        notes: t.notes || '',
        tasks: [{
          id: t.id || genId(),
          name: t.job || 'Task',
          start: t.start,
          finish: t.finish,
          notes: t.notes || '',
          order: 0,
        }],
      });
    });
    delete p.tasks;
    saveProjects();
  }
  if (!p.boardColumns) p.boardColumns = JSON.parse(JSON.stringify(DEFAULT_BOARD_COLUMNS));
  showLiveArrays();
  tidy(p.id, function () {
    ensureJobAndTaskIds(jobs);
    numberJobs();
    ensureCardIds(boardCards);
    boardCards.forEach(ensureCardChecklists);
    ensureCalendarEventIds(calendarEvents);
  });
  if (p.header.bgPhoto) localStorage.setItem('gantt_header_bg_photo_v1', p.header.bgPhoto);
  else localStorage.removeItem('gantt_header_bg_photo_v1');
  if (p.header.boardBgPhoto) localStorage.setItem('gantt_board_bg_photo_v1', p.header.boardBgPhoto);
  else localStorage.removeItem('gantt_board_bg_photo_v1');
  applyThemeColor();
  applyProjectBgVisual();

  // Section 6: link/adopt any cards that predate the jobId field, before
  // the schema-lock pass (in saveActiveProject()) normalizes tasks and cards
  // for every job.
  tidy(p.id, migrateOrphanedCards);
  saveActiveProject();
}

export function saveActiveProject(): void {
  const p = getActiveProject();
  if (!p) return;

  // Section 1: maintain schema invariant before saving
  tidy(p.id, function () {
    jobs.forEach(function (job) {
      ensureJobTasksMatchColumns(job);
      ensureJobHasCards(job);
    });
  });

  p.jobs = jobs;
  p.boardColumns = BOARD_COLUMNS;
  p.workflowItems = WORKFLOW_ITEMS;
  p.boardCards = boardCards;
  p.calendarEvents = calendarEvents;
  p.fieldOptions = fieldOptions;
  p.header.title = document.getElementById('headerTitle')!.textContent!.trim();
  // The header text IS the project/board name as far as anyone using the
  // app can tell — keep the two in sync so editing it (already possible,
  // it's contenteditable) actually renames the project everywhere its name
  // shows up (the project switcher's tooltip, etc.) instead of just
  // changing the display text while the underlying name silently stays the
  // old one. Guarded against blanking it out if the title is momentarily
  // empty mid-edit.
  if (p.header.title) p.name = p.header.title;
  p.header.subtitle = document.getElementById('headerSubtitle')!.textContent!.trim();
  p.header.theme = getSavedThemeColor();
  p.header.bgPhoto = localStorage.getItem('gantt_header_bg_photo_v1') || null;
  p.header.boardBgPhoto = localStorage.getItem('gantt_board_bg_photo_v1') || null;
  saveProjects();
  // Anything this edit made (e.g. assigning yourself) isn't news to you.
  noteMyEdit();
}

// Used to confirm() first — a one-click accidental project switch was a
// single fat-finger away from the settings menu. Removed per Karl's own
// request (it got in the way on the deliberate path far more often than
// it ever caught a real accident); the item's own position at the bottom
// of the menu, grouped with Log Out (see its own comment in index.html),
// is what guards against that now.
export function toggleProject(): void {
  const ids = activeProjectIds();
  if (ids.length < 2) return;
  const currentIdx = ids.indexOf(activeProjectId as string);
  const nextIdx = (currentIdx + 1) % ids.length;
  switchProject(ids[nextIdx]);
}

export function updateProjectToggle(): void {
  const item = document.getElementById('projectToggleBtn');
  const label = document.getElementById('projectToggleLabel');
  if (!item) return;
  // Fail closed until the real tier/project assignment is confirmed (see
  // roleConfirmed) — same reasoning as switchProject()'s own guard, applied
  // to the item itself so it doesn't sit there clickable during the brief
  // window right after a page load/refresh before that's known.
  // A restricted (non-admin, project-scoped) account has nothing to toggle
  // to — hiding the item entirely reads more honestly than leaving a
  // permanently-disabled control around, matching how this codebase already
  // hides irrelevant UI outright elsewhere (e.g. the mobile view switcher).
  // Kept as bespoke JS rather than data-min-tier since this depends on the
  // ACCOUNT's project assignment, not just its role tier.
  if (!roleConfirmed || (currentUserRole !== 'admin' && currentAssignedProjectId)) {
    (item as HTMLElement).style.display = 'none';
    return;
  }
  // Admins always get it (it's where projects are added); others only
  // when there's more than one project to pick from.
  const isAdmin = currentUserRole === 'admin';
  if (!isAdmin && activeProjectIds().length < 2) {
    (item as HTMLElement).style.display = 'none';
    return;
  }
  (item as HTMLElement).style.display = '';
  if (label) label.textContent = isAdmin ? 'Projects' : 'Switch project';
}

// Both a date change and fresh progress can arrive during a drag. Wait
// until it ends so a redraw cannot replace a bar or an in-progress edit.
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let dateChanged = false;
export function refreshSchedule(newDay = false): void {
  dateChanged ||= newDay;
  clearTimeout(refreshTimer);
  if (isBusyEditing()) {
    refreshTimer = setTimeout(refreshSchedule, 1000);
    return;
  }
  if (dateChanged) syncCardColumns(); // stages follow the dates
  if (isPanelActive('board')) renderBoard();
  if (!newDay && isPanelActive('gantt')) renderGantt();
  if (dateChanged) {
    if (isPanelActive('calendar')) renderCalendar();
    if (isPanelActive('home')) renderHomeDashboard();
    if (isPanelActive('checklist')) renderMyChecklist();
    refreshVisibleStage();
  }
  dateChanged = false;
}

export function renderAll(): void {
  // The loading bars' numbers: fetched now and then; drawn on the next render when they changed
  // (not in the middle of someone's drag or typing).
  ensureProgressLoaded(refreshSchedule);
  renderGantt();
  renderJobList();
  updateJobCount();
  renderBoard();
  renderCalendar();
  renderMyChecklist();
  renderHomeDashboard();
  renderJobChatIfShown();
  renderReportsIfActive();
  refreshStagePages();
  updateProjectToggle();
  applyPermissionGating();
}

// Sweeps every element tagged data-min-tier="<tier>" (added across this
// file's template strings — job/board/checklist/comment/settings controls)
// and disables inputs/buttons/selects or hides everything else per the
// current account's tier, via hasMinTier(). Runs at the end of renderAll()
// (called on init, every switchProject, and every remote snapshot refresh —
// see its own call sites) so it self-heals after any re-render without
// individual render functions needing to know about permissions at all.
// Extends this file's existing convention of disabling a control at render
// time rather than guarding inside the handler (e.g. the checklist
// visibility picker's `sel.disabled = !isAdmin`, see canAssignChecklistStages())
// — this is that same idea generalized across the whole app via one data
// attribute instead of one-off boolean checks per control.
export function applyPermissionGating(): void {
  document.querySelectorAll('[data-min-tier]').forEach(function (el) {
    const allowed = hasMinTier((el as HTMLElement).dataset.minTier!);
    // Settings menu items are real <button>s since A5 but still hide
    // outright (as they did as divs) rather than sit there greyed out.
    const isMenuItem = el.classList.contains('settings-dropdown-item');
    if (!isMenuItem && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'BUTTON' || el.tagName === 'TEXTAREA')) {
      (el as HTMLInputElement).disabled = !allowed;
    } else {
      el.classList.toggle('perm-hidden', !allowed);
    }
  });
  // Job add/delete/duplicate, and the Archived Jobs list's own delete
  // button, get the same full-hide treatment — a greyed-out Delete/
  // Duplicate button sitting right in the job form reads as "still there"
  // even when inert. Delete/duplicate also have their own job-context
  // visibility (see editJob()/addNewJob(), which run before this on any
  // given call) — only ever overridden in the hide direction here, never
  // forced back visible (showing them for a brand-new unsaved job would be
  // wrong regardless of tier).
  const addJobBtn = document.querySelector('.job-rail-add-btn') as HTMLElement | null;
  if (addJobBtn) addJobBtn.style.display = hasMinTier('projectAdmin') ? '' : 'none';
  ['deleteBtn', 'duplicateJobBtn'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el && !hasMinTier('projectAdmin')) el.style.display = 'none';
  });
  document.querySelectorAll('#archivedJobsList [data-action="delete"]').forEach(function (el) {
    if (!hasMinTier('projectAdmin')) (el as HTMLElement).style.display = 'none';
  });
  // A SEPARATE second set entirely — renderJobList() builds its own
  // "+ Add Job" tile at the bottom of the scrolling list, plus a
  // "⋯" menu button (Duplicate/Delete) on every individual job card, none of which
  // share any element with the ones above (those live in the Jobs rail
  // header and the job edit form). Missed in the original pass since
  // they're a different button on a different part of the screen calling
  // the same underlying functions — hence still visibly "there" even after
  // duplicateJob()/promptDeleteJob()/addNewJob() were locked down at the
  // function level.
  const jobListAddBtn = document.querySelector('.job-list-add-btn') as HTMLElement | null;
  if (jobListAddBtn) jobListAddBtn.style.display = hasMinTier('projectAdmin') ? '' : 'none';
  if (!hasMinTier('projectAdmin')) {
    document.querySelectorAll('.job-card .job-card-menu-btn').forEach(function (el) {
      (el as HTMLElement).style.display = 'none';
    });
  }
  // Job Chat's Post button: the generic data-min-tier sweep above
  // already re-enables it on every render for anyone with commenter+
  // tier, which would silently undo updateJobChatComposeState()'s
  // "no job picked yet" disable the moment any render ran afterward
  // (renderAll()'s own trailing applyPermissionGating() call included).
  // Re-asserted here instead, since this function is the one thing
  // guaranteed to run last after any re-render (see its own comment up
  // top) — only ever adds the disable, never removes one the tier check
  // above already decided.
  const jobChatPostBtn = document.getElementById('jobChatPostBtn') as HTMLButtonElement | null;
  const jobChatPicker = document.getElementById('jobChatJobPicker') as HTMLSelectElement | null;
  if (jobChatPostBtn && jobChatPicker && !jobChatPostBtn.disabled && !jobChatPicker.value) {
    jobChatPostBtn.disabled = true;
  }
}

// Gives the jobs ascending numbers in the order they are in. They share out the
// numbers they have: this browser may not have every job (a member only gets
// their own), so counting from 0 would put them in front of the others.
function numberJobs(): void {
  if (!jobs.some(function (job, i) { return i > 0 && !((job.order as number) > (jobs[i - 1].order as number)); })) return;
  const places = jobs.map(function (job) { return job.order as number; }).filter(Number.isFinite).sort(function (a, b) { return a - b; });
  let last = -1;
  jobs.forEach(function (job, i) { job.order = last = i < places.length ? Math.max(places[i], last + 1) : last + 1; });
}
// Override old save functions to use project layer
export function saveJobs(): void {
  ensureJobAndTaskIds(jobs);
  // Numbered again only if the order changed: taking one job out must not
  // count as a change to every job after it.
  numberJobs();
  saveActiveProject();
  queueSharedSync();
}

// Targeted, immediate pushes (not the debounced queueSharedSync()) — see
// pushBoardColumnsToShared()/pushFieldOptionsToShared() for why routine
// saves must never touch these two fields.
export function saveBoardColumns(): void { saveActiveProject(); pushBoardColumnsToShared(activeProjectId as string); }
export function saveWorkflowItems(): void { saveActiveProject(); pushWorkflowItemsToShared(activeProjectId as string); }
export function saveBoardCards(): void { ensureCardIds(boardCards); saveActiveProject(); queueSharedSync(); }
export function saveCalendarEvents(): void { ensureCalendarEventIds(calendarEvents); saveActiveProject(); queueSharedSync(); }
export function saveFieldOptions(): void { saveActiveProject(); pushFieldOptionsToShared(activeProjectId as string); }
// Runs whenever the subtitle loses focus, changed or not.
export function saveHeader(): void {
  const p = getActiveProject();
  if (!p) return;
  saveActiveProject();
  const known = serverCopy(p.id).fields.header.value;
  if (known && (known.subtitle || '') === p.header.subtitle && (known.title || known.name) === p.header.title) return;
  logActivity('updated header');
  pushHeaderToShared(activeProjectId as string);
}

// ===== Cross-project job links =====
// A link is per-job (not whole-project) and renders as a real,
// precisely-dated row on the Gantt/Calendar — never the Board — rather
// than a loosely-positioned translucent backdrop like the ghost overlay
// above. Stored symmetrically: linking job A (in project A) to job B (in
// project B) writes a `.link = { jobId, projectId }` on BOTH jobs,
// pointing at each other. THIS part — the link's existence — is shared,
// synced data: everyone should see that two jobs are linked.
//
// Whether the link is actually turned ON, though, is deliberately a
// per-browser localStorage preference (see LINK_ENABLED_KEY below), same
// as the ghost overlay — turning it on used to be shared/synced, meaning
// one person flipping it on made the linked job appear on everyone's
// schedule, which wasn't the intent (a report from real usage: it was
// "turning on for everyone" when only one person wanted to see it).
export const LINK_ENABLED_KEY = 'aps-planner:link-enabled-v1';
let localEnabledLinks: Record<string, boolean> = {}; // { [jobId]: true }

export function loadLinkEnabledPref(): void {
  try {
    const saved = localStorage.getItem(LINK_ENABLED_KEY);
    localEnabledLinks = saved ? JSON.parse(saved) : {};
  } catch (e) {
    localEnabledLinks = {};
  }
}
export function saveLinkEnabledPref(): void {
  localStorage.setItem(LINK_ENABLED_KEY, JSON.stringify(localEnabledLinks));
}
export function isLinkEnabledLocally(jobId: string): boolean {
  return !!localEnabledLinks[jobId];
}
// Mirrors both sides of the link locally, same as the old shared version
// mirrored both sides remotely — so turning it on from either job (or
// either project) shows consistently for THIS browser, without touching
// what anyone else sees.
export function setLinkEnabledLocally(jobId: string, otherJobId: string, enabled: boolean): void {
  if (enabled) { localEnabledLinks[jobId] = true; localEnabledLinks[otherJobId] = true; }
  else { delete localEnabledLinks[jobId]; delete localEnabledLinks[otherJobId]; }
  saveLinkEnabledPref();
}

// Every other (not archived) project, for "Link to a job in another
// project". The first one is the default pick.
export function getOtherProjectIds(projectId: string | null): string[] {
  return activeProjectIds().filter(function (id) { return id !== projectId; });
}

// One entry per active-project job whose link is turned on for THIS
// browser (see isLinkEnabledLocally), carrying the *referenced* job's own
// data (tasks/phases) tagged so every render seam can treat it as a
// normal-but-read-only row.
export function getLinkedReferenceJobs(): Job[] {
  // Admin/Project Admin only — a stale "on" flag from before a tier
  // downgrade (see toggleJobLinkEnabledUI()) shouldn't keep leaking a
  // linked job in here.
  if (!hasMinTier('projectAdmin')) return [];
  return jobs.reduce(function (acc: Job[], job) {
    const link = job.link;
    if (!link || !isLinkEnabledLocally(job.id)) return acc;
    const otherProj = projects[link.projectId];
    const refJob = otherProj && (otherProj.jobs || []).find(function (j) { return j.id === link.jobId; });
    if (!refJob) return acc; // the other job was deleted/unlinked remotely — nothing to show
    acc.push(Object.assign({}, refJob, {
      isLinkedReference: true,
      linkedFromProjectName: otherProj.name || '',
      linkedFromProjectId: link.projectId,
    }));
    return acc;
  }, []);
}

// Read-only rows/bars for a linked reference job route clicks here instead
// of editJob() — switches to its home project (if needed) and opens it
// there, rather than trying to edit a job that isn't this project's own.
export function jumpToLinkedJobReference(job: Job): void {
  if (!job.isLinkedReference || !job.linkedFromProjectId) return;
  switchProject(job.linkedFromProjectId);
  editJob(job.id);
}

// jobA/projectAId identify a job in the CURRENT (active) project;
// jobBId/projectBId identify the job being linked to, which may live in
// either project. The link itself is shared (everyone should see the two
// jobs are linked) — whether it's turned ON is not (see
// isLinkEnabledLocally above), so there's no "enabled" here at all
// anymore; "link" and "turn on" are still deliberately two separate
// steps, the second one just doesn't leave this browser.
export function linkJobs(jobA: Job, projectAId: string, jobBId: string, projectBId: string): boolean {
  const jobB = ((projects[projectBId] && projects[projectBId].jobs) || []).find(function (j) { return j.id === jobBId; });
  if (!jobB) return false;
  jobA.link = { jobId: jobB.id, projectId: projectBId };
  jobB.link = { jobId: jobA.id, projectId: projectAId };
  saveJobs();
  queueSharedSync(projectAId);
  queueSharedSync(projectBId);
  return true;
}

// Purely local now — no sync push. jobId/projectId can be the job the
// user has open OR the job it's linked to (both carry a mirrored `.link`
// pointing at each other); only the counterpart's id is actually needed,
// to mirror the on/off state locally for both sides of the link the same
// way the old shared version mirrored it for both sides remotely.
export function setJobLinkEnabled(jobId: string, projectId: string | null, enabled: boolean): void {
  const proj = projects[projectId as string];
  const job = proj && (proj.jobs || []).find(function (j) { return j.id === jobId; });
  if (!job || !job.link) return;
  setLinkEnabledLocally(job.id, job.link.jobId, enabled);
}

export function unlinkJobById(jobId: string, projectId: string | null): void {
  const proj = projects[projectId as string];
  const job = proj && (proj.jobs || []).find(function (j) { return j.id === jobId; });
  if (!job || !job.link) return;
  const otherProjectId = job.link.projectId;
  const otherJobId = job.link.jobId;
  const otherProj = projects[otherProjectId];
  const otherJob = otherProj && (otherProj.jobs || []).find(function (j) { return j.id === otherJobId; });
  // Local on/off state has no meaning once the link itself is gone.
  delete localEnabledLinks[jobId];
  delete localEnabledLinks[otherJobId];
  saveLinkEnabledPref();
  delete job.link;
  if (otherJob) delete otherJob.link;
  saveJobs();
  queueSharedSync(projectId as string);
  queueSharedSync(otherProjectId);
}

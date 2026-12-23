// Boot glue: init() (the app's own startup sequence, once a session
// token is available), the fresh-device loading overlay, the global
// Escape-key and click-outside handlers, mergeTombstones(), and the
// boot() IIFE itself (awaits a session token, then calls init()).
import { loadDarkModePref } from './theme';
import { isNotificationsOpen, closeNotifications } from './notifications';
import { isAssistantOpen, closeAssistant } from './assistant';
import { maybeShowTutorialPrompt } from './onboarding';
import { getSessionToken } from '../auth/login';
import { decodeSessionTokenPayload } from '../auth/session';
import { applyIdentityFromTokenPayload } from '../auth/permissions';
import { pruneStrayEmptyProjects, initOutbox } from '../sync/outbound';
import { confirmLoadedProjects } from '../sync/server-copy';
import { isBusyEditing, setupRoomSync } from '../sync/connection';
import { refreshActiveProjectFromShared, afterChanges } from '../sync/inbound';
import { renderGantt, hideDatePopover, setupScrollSync, isGanttReorderAnimating } from '../views/gantt';
import { initCalendarDragHandlers, buildCalendarEventColorPresets } from '../views/calendar';
import { closeAllColSettings, initCardFormAutosaveListeners } from '../views/board';
import { closeAllMsDropdowns, closeTopModal, isPanelActive, initModalKeyboard } from '../utils/ui';
import { closeSettingsMenu } from './settings-menu';
import { loadLinkEnabledPref, loadProjects, readLocalProjectsText, enforceFixedProjectSet, loadActiveProjectData, renderAll, refreshSchedule, freshLocalSeed } from './project';
import { syncCardColumns } from '../core/jobs';
import { cancelEdit, initJobFormAutosaveListeners, buildColorPresets } from '../views/job-form';
import { initStaticEventListeners } from './static-event-wiring';
import { updateAccountButton } from './account-nav';
import { startDeletionStatusChecks } from './compliance';
import { TOMBSTONE_TTL_MS } from '../../worker/src/sync-wire';
import { initUndo, finishLeftoverJobDeletes } from './undo';

// Deleted ids are forgotten after TOMBSTONE_TTL_MS here as on the server,
// whose own check is what really keeps an old device from bringing
// something back.

export function mergeTombstones(a: Record<string, number> | undefined, b: Record<string, number>): Record<string, number> {
  const merged = Object.assign({}, a || {}, b || {});
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  Object.keys(merged).forEach(function (id) {
    if (!merged[id] || merged[id] < cutoff) delete merged[id];
  });
  return merged;
}

// Only for a device with zero locally-cached project data (see
// freshLocalSeed, set by migrateFromLegacy()) — covers the fabricated
// placeholder projects init() still creates internally (other code
// relies on projects/activeProjectId always being populated) so the user
// sees a loading screen instead of a flash of fake project names, until
// the real snapshot arrives and replaces them. Safety-net timeout in case
// the connection never completes, so a bad network doesn't strand the
// user on a blank spinner forever — falls back to showing whatever
// loaded (same as pre-loading-screen behavior).
let freshLoadOverlayTimer: ReturnType<typeof setTimeout> | null = null;
export function showFreshLoadOverlay(): void {
  const el = document.getElementById('freshLoadOverlay');
  if (el) el.classList.add('show');
  if (freshLoadOverlayTimer) clearTimeout(freshLoadOverlayTimer);
  freshLoadOverlayTimer = setTimeout(hideFreshLoadOverlay, 20000);
}
export function hideFreshLoadOverlay(): void {
  if (freshLoadOverlayTimer) clearTimeout(freshLoadOverlayTimer);
  freshLoadOverlayTimer = null;
  const el = document.getElementById('freshLoadOverlay');
  if (el) el.classList.remove('show');
}

// savedText: the local copy, read (asynchronously, from IndexedDB) by
// boot() before this runs. Omitted, loadProjects() reads localStorage.
export function init(savedText?: string | null): void {
  initStaticEventListeners();
  updateAccountButton();
  loadProjects(savedText);
  enforceFixedProjectSet();
  initUndo();
  initModalKeyboard();
  if (freshLocalSeed) showFreshLoadOverlay();
  loadLinkEnabledPref();
  loadDarkModePref();
  loadActiveProjectData();
  // From here on, anything that differs from what was loaded is a change
  // that has to be sent.
  confirmLoadedProjects();
  // Changes an earlier visit couldn't send.
  initOutbox(function (ids) { if (activeProjectId && ids.indexOf(activeProjectId) !== -1) afterChanges(activeProjectId, true); });
  // Catches a stray empty "Untitled Project" already sitting in this
  // browser's own local data (from before a fresh snapshot even arrives) —
  // see pruneStrayEmptyProjects(). Safe to call this early: messages queue
  // until the socket actually connects.
  pruneStrayEmptyProjects();
  // Same: a job delete held back for Undo by a page that was killed
  // mid-window (see src/app/undo.ts).
  finishLeftoverJobDeletes();
  buildColorPresets();
  renderAll();
  setupScrollSync();
  buildCalendarEventColorPresets();
  initJobFormAutosaveListeners();
  initCardFormAutosaveListeners();
  maybeShowTutorialPrompt();
  let day = new Date().toDateString();
  const checkDay = () => {
    const now = new Date().toDateString();
    if (day !== now && !document.hidden) { day = now; refreshSchedule(true); }
  };
  document.addEventListener('visibilitychange', checkDay);
  setInterval(() => {
    checkDay();
    if (isPanelActive('gantt') && !barMoveState && !barResizeState && !tickResizeState && !isGanttReorderAnimating()) renderGantt();
    syncCardColumns();
    // Safety net: a remote update deferred while isBusyEditing() was true
    // is normally caught up on the next focusout, but that relies on focus
    // actually shifting somewhere afterward — e.g. closing a modal by
    // clicking a button with nothing else focused might not fire one. This
    // guarantees it's never stuck for more than a minute regardless.
    if (pendingRemoteRefresh && !isBusyEditing()) {
      pendingRemoteRefresh = false;
      refreshActiveProjectFromShared();
    }
  }, 60000);
}

// Snapshot before the click's own handlers run (mousedown fires first),
// so the outside-click-closes-the-drawer check below can tell "this click
// opened/switched to a different job" apart from "this click was genuinely
// outside and nothing else touched editingJobId."
let editingJobIdAtMouseDown: string | null = null;
let mouseDownTarget: EventTarget | null = null;
// A menu or member list open over everything else when the click began: a
// click elsewhere closes that and nothing under it.
let menuOpenAtMouseDown = false;
document.addEventListener('mousedown', function (e) {
  editingJobIdAtMouseDown = editingJobId;
  mouseDownTarget = e.target;
  menuOpenAtMouseDown = !!document.querySelector('.ms-dropdown.open, #settingsDropdown.show, #accountDropdown.show');
}, true);

document.addEventListener('click', function (e) {
  const target = e.target as HTMLElement;
  // The Settings and Account menus are separate top-level elements from
  // their buttons (inside .settings-menu-wrap / .account-menu-wrap), so
  // check all four.
  if (!target.closest('.settings-menu-wrap, .account-menu-wrap, #settingsDropdown, #accountDropdown')) closeSettingsMenu();

  // Close column settings dropdowns
  if (!target.closest('.board-col-settings-wrap')) closeAllColSettings();

  // Close member multi-select dropdowns (Members custom field, calendar
  // event "Visible to")
  if (!target.closest('.ms-dropdown')) closeAllMsDropdowns();

  const menuWasOpen = menuOpenAtMouseDown;
  const pressedOn = mouseDownTarget;
  menuOpenAtMouseDown = false; // a click from the keyboard has no mousedown of its own
  mouseDownTarget = null;
  if (menuWasOpen) return;

  if (BACKDROP_CLOSES.indexOf(target.id) !== -1) {
    if (pressedOn === target) closeTopModal();
    return;
  }

  // Close the job drawer on a click outside it — but not for a click that
  // opened/switched it in the first place (a Gantt bar or Calendar entry
  // for a different job also opens the drawer; without this check, this
  // same click closing it right back would make those unusable while the
  // drawer was already open). editingJobIdAtMouseDown lets us tell the two
  // apart: if the job actually being edited changed during this click,
  // something else already handled it deliberately.
  //
  // e.target.isConnected guards a second case: the "+ Add Job" button at
  // the bottom of the list opens the drawer and then calls renderJobList(),
  // which rebuilds the list and destroys that very button — all inside
  // this same click, before it finishes bubbling here. A detached node
  // isn't "contained" by anything, so without this check the click looked
  // like it came from outside both the rail and the drawer and closed it
  // right back. If the target's been removed from the document by its own
  // click handler, we can't trust the containment check either way, so
  // just leave the drawer alone.
  const formArea = document.getElementById('formArea');
  if (formArea && formArea.classList.contains('open') && target.isConnected &&
      !formArea.contains(target) && !document.getElementById('jobRail')!.contains(target) &&
      !target.closest('.modal-overlay') && editingJobId === editingJobIdAtMouseDown) {
    cancelEdit();
  }
});

// Escape closes one thing at a time: whatever is on top. Menus and pickers
// with their own Escape handling (Help, the job card menu, @mentions, a board's
// settings) mark the event handled or stop it, so it does nothing more here.
function closeTopLayer(): boolean {
  if (document.querySelector('.ms-dropdown.open')) { closeAllMsDropdowns(); return true; }
  if (closeTopModal()) return true;
  if (document.querySelector('#settingsDropdown.show, #accountDropdown.show')) { closeSettingsMenu(); return true; }
  if (isNotificationsOpen()) { closeNotifications(true); return true; }
  if (isAssistantOpen()) { closeAssistant(true); return true; }
  const datePopover = document.getElementById('datePopover');
  if (datePopover && datePopover.classList.contains('show')) { hideDatePopover(); return true; }
  const jobFormEl = document.getElementById('jobForm');
  if (jobFormEl && jobFormEl.style.display !== 'none') { cancelEdit(); return true; }
  return false;
}
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (closeTopLayer()) e.preventDefault();
});

// The dialogs that close on a click beside them (on the backdrop). The press
// has to start there too, so selecting text in a box and letting go outside
// it doesn't count.
const BACKDROP_CLOSES = ['deleteModal', 'cardModal', 'calendarEventModal', 'manageFieldsModal', 'themeModal'];

{
  const headerSubtitle = document.getElementById('headerSubtitle');
  if (headerSubtitle) {
    headerSubtitle.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); (this as HTMLElement).blur(); }
    });
    headerSubtitle.addEventListener('paste', function (e) {
      e.preventDefault();
      const text = ((e as ClipboardEvent).clipboardData || (window as any).clipboardData).getData('text/plain');
      document.execCommand('insertText', false, text);
    });
  }
}

// Initialize — gated behind a valid session first. Previously the app
// rendered immediately from whatever project data was cached locally while
// auth happened lazily in the background (the login prompt only appeared
// once something, usually the WebSocket connect, actually needed a token),
// so a logged-out visitor briefly saw the full app shell before ever being
// asked to sign in. getSessionToken() returns instantly if a still-valid
// token is already cached (no visible interruption for a returning,
// already-logged-in user) or awaits the login overlay otherwise.
export async function boot(): Promise<void> {
  const token = await getSessionToken();
  applyIdentityFromTokenPayload(decodeSessionTokenPayload(token));
  init(await readLocalProjectsText());
  initCalendarDragHandlers();
  setupRoomSync();
  startDeletionStatusChecks();
}

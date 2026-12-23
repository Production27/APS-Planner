// The public, non-admin team roster (cachedUserRoster, via /users/roster) —
// used by Board/Calendar/Checklist's PM/Foreman/Members pickers and
// checklist-assignee dropdowns. Deliberately separate from Manage Users'
// own admin-only roster-with-role (src/app/users-admin.ts's loadUsersList(),
// hitting /users/list) — this one strips role for privacy, per the Worker's
// own /users/roster handler.
import { postUsersEndpoint } from './worker-client';
import { showToast } from '../utils/ui';

// cachedUserRoster stays a real `var` in index.html (not owned here) —
// declared once in src/shared-globals.d.ts since well over a dozen already-
// extracted src/ files (board.ts/calendar.ts/checklist.ts/etc.) all read it
// directly as an ambient global, same as jobs/boardCards/BOARD_COLUMNS.

// pm/foreman ('user-select' fields) store a USERNAME, not a display name —
// resolve it for display purposes (board card face, etc.). Falls back to
// the raw username if the roster hasn't loaded yet or the account is gone,
// same defensive fallback getLeadRoster() uses.
export function displayNameForUsername(username: string): string {
  const match = (cachedUserRoster || []).find(function (u) { return u.username === username; });
  return match ? match.displayName : username;
}

// PM/Foreman ('user-select' fields) only offer accounts marked as a Lead
// (see the Classification field in Manage Users / handleUsersAdd's
// newIsLead). If a job's already-stored value belongs to an account that
// isn't (or is no longer) a Lead, keep it in the list anyway so the
// dropdown doesn't silently blank out an existing pick.
export function getLeadRoster(currentValueUsername: string): { username: string; displayName: string; isLead: boolean }[] {
  const roster = cachedUserRoster || [];
  const leads = roster.filter(function (u) { return u.isLead; });
  if (currentValueUsername && !leads.some(function (u) { return u.username === currentValueUsername; })) {
    const existing = roster.find(function (u) { return u.username === currentValueUsername; });
    // Not in the list at all (account removed): still shown, by username.
    leads.push(existing || { username: currentValueUsername, displayName: currentValueUsername, isLead: false });
  }
  return leads;
}

// Loaded once and kept (a successful fetch with zero accounts sets it to
// []). A failed fetch is not cached, but it isn't asked again right away
// either: every caller used to start its own request, and each one's
// "loaded" callback re-rendered, which asked again, so one dropped
// connection became an endless run of requests and error messages.
// Now there is one shared request at a time, a wait after a failure, and one
// message until the list has loaded.
const RETRY_FIRST_MS = 30 * 1000;
const RETRY_MAX_MS = 5 * 60 * 1000;
let loading: Promise<void> | null = null;
let loadNumber = 0;
let retryDelay = RETRY_FIRST_MS;
let retryAfter = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failureShown = false;
const waiting = new Map<string, () => void>();

function loadRoster(): Promise<void> {
  const mine = ++loadNumber;
  let loaded = false;
  const run: Promise<void> = postUsersEndpoint('users/roster').then(function (data) {
    if (mine !== loadNumber) return; // a newer request has taken over (reloadUserRoster())
    cachedUserRoster = data.users || [];
    loaded = true;
    retryDelay = RETRY_FIRST_MS;
    retryAfter = 0;
    failureShown = false;
  }, function (e: any) {
    if (mine !== loadNumber) return;
    console.error('Failed to load team roster:', e);
    retryAfter = Date.now() + retryDelay;
    if (!failureShown) {
      failureShown = true;
      showToast("Couldn't load the team list — " + (e.message || String(e)), 'error');
    }
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (waiting.size && !loading) void loadRoster();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  }).then(function () {
    if (loading === run) loading = null;
    if (!loaded) return;
    const ready = Array.from(waiting.values());
    waiting.clear();
    ready.forEach(function (fn) {
      try { fn(); } catch (err) { console.error('Redraw after the team list loaded failed', err); }
    });
  });
  loading = run;
  return run;
}

// Resolves with [] if the list can't be loaded right now. To redraw something
// once it IS loaded, use whenUserRosterLoads() instead of .then() on this.
export async function ensureUserRosterLoaded(): Promise<{ username: string; displayName: string; isLead: boolean }[]> {
  if (cachedUserRoster) return cachedUserRoster;
  if (loading) await loading;
  else if (Date.now() >= retryAfter) await loadRoster();
  return cachedUserRoster || [];
}

// Calls redraw once the list has loaded, however many tries that takes. One
// per key: a view that asks again on every render still redraws only once.
export function whenUserRosterLoads(key: string, redraw: () => void): void {
  if (cachedUserRoster) { redraw(); return; }
  waiting.set(key, redraw);
  void ensureUserRosterLoaded();
}

// After an account is added, changed or removed: fetch the list again, and
// keep using the old one until the new one is here. (Emptying it first left
// every open PM/Foreman/Members picker with nothing to show.)
export function reloadUserRoster(redraw: () => void): void {
  waiting.set('reload', redraw);
  void loadRoster();
}

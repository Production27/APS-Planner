// Sync connection: the WebSocket's lifecycle, checking that it's really
// alive, and the status pill.
//
// What flows over it: src/sync/outbound.ts (sending) and src/sync/inbound.ts
// (receiving). "Live" means caught up, not just connected: it shows once the
// snapshot that follows every (re)connect has been merged in.
//
// isBusyEditing() reads barMoveState/tickResizeState/barResizeState/
// calDragState (Gantt/Calendar's own drag-in-progress flags, in
// src/views/gantt-drag.ts and src/views/calendar-drag.ts) and draggedCardId/
// draggedColId (Board's own, in src/views/board-drag.ts).
import { sendPresenceUpdate } from './presence';
import { setStoredSessionToken } from '../auth/session';
import { reauthenticateOnce, buildRoomWsUrl, getSessionToken } from '../auth/login';
import { connectionLost, isReady, isRetrying, oldestUnanswered, keepUnsent } from './outbound';
import { unsentChangeCount, keptOnDevice, pageOwner, signedInUser } from './outbox';
import ReconnectingWebSocket from 'reconnecting-websocket';

// Ambient globals this file shares verbatim with other src/ files
// (roomSocket, roomEverConnected, pendingWrites, draggedCardId,
// draggedColId, etc.) are declared once in src/shared-globals.d.ts, not
// repeated here.
declare global {
  function handleRoomMessage(msg: unknown): void;
}

// Small labeled pill, bottom-right (roadmap B3; it used to be an unlabeled
// dot). The label says the state in a word or two: "Live", "Connecting…",
// "Reconnecting…", "Saving…" (only when it takes a while), "Offline",
// "Offline: 3 changes waiting", "Not saved".
// The longer reason is the native tooltip on hover, and a click or tap
// expands the pill to show it inline (phones have no hover). Styles are the
// SYNC INDICATOR block in styles/popups.css. The element keeps the id syncDot.
let syncDotEl: HTMLElement | null = null;
let syncLabelEl: HTMLElement | null = null;
let syncDetailEl: HTMLElement | null = null;
let syncState = 'ok';
let syncTooltip = '';
let syncOffline = false;
let offlineEscalateTimer: ReturnType<typeof setTimeout> | null = null;

function initSyncIndicator(): void {
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'syncDot';
  pill.className = 'sync-pill';
  pill.setAttribute('aria-live', 'polite');
  pill.innerHTML = '<span class="sync-pill-dot" aria-hidden="true"></span><span class="sync-pill-label"></span><span class="sync-pill-detail"></span>';
  pill.addEventListener('click', function () {
    pill.classList.toggle('expanded');
    pill.setAttribute('aria-expanded', String(pill.classList.contains('expanded')));
  });
  document.body.appendChild(pill);
  syncDotEl = pill;
  syncLabelEl = pill.querySelector('.sync-pill-label');
  syncDetailEl = pill.querySelector('.sync-pill-detail');
}

function pendingChangesText(): string {
  const n = unsentChangeCount();
  return n === 0 ? '' : n === 1 ? '1 change waiting' : n + ' changes waiting';
}

function renderSyncIndicator(): void {
  if (!syncDotEl || !syncLabelEl || !syncDetailEl) return;
  let label: string;
  const notKept = syncState !== 'ok' && !keptOnDevice() && unsentChangeCount() > 0;
  if (notKept) label = (syncOffline ? 'Offline: ' : '') + 'changes not kept on this device';
  else if (syncState === 'ok') label = 'Live';
  else if (syncState === 'connecting') label = syncTooltip || 'Connecting…';
  else if (syncOffline) label = pendingChangesText() ? 'Offline: ' + pendingChangesText() : 'Offline';
  else label = 'Not saved';
  const detail = notKept ? 'This device has no room left, so your last changes are only in this page. Keep it open until they are saved.' : syncTooltip ||(syncState === 'ok' ? 'Connected. Changes save as you make them.' : '');
  syncDotEl.dataset.state = syncState;
  syncDotEl.title = syncState === 'ok' ? 'Live' : detail;
  syncLabelEl.textContent = label;
  syncDetailEl.textContent = detail && detail !== label ? detail : '';
}

// state: 'ok' (quiet "Live" — connected, nothing wrong, the default/happy
// state most of the time), 'connecting' (amber, e.g. initial connect or a
// fresh disconnect that might recover in a second or two), 'problem' (red,
// pulsing dot — offline long enough to matter, or a write that hasn't
// confirmed in 8+ seconds).
function setSyncIndicator(state: string, tooltip?: string): void {
  syncState = state;
  syncTooltip = tooltip || '';
  renderSyncIndicator();
}

// Works out the state from what's really going on. Called whenever
// something is queued, answered, or the connection changes.
const SLOW_SAVE_MS = 3000;
let slowSaveTimer: ReturnType<typeof setTimeout> | null = null;
function refreshSyncIndicator(): void {
  if (!isReady() || isRetrying()) { renderSyncIndicator(); return; }
  if (slowSaveTimer) { clearTimeout(slowSaveTimer); slowSaveTimer = null; }
  const oldest = oldestUnanswered();
  if (oldest === null) { setSyncIndicator('ok'); return; }
  const wait = oldest + SLOW_SAVE_MS - Date.now();
  if (wait > 0) {
    if (syncState !== 'ok') setSyncIndicator('ok');
    slowSaveTimer = setTimeout(refreshSyncIndicator, wait);
  } else if (syncState === 'ok') setSyncIndicator('connecting', 'Saving…');
}

// A one-second wifi blip shouldn't turn red, only a connection that has
// stayed down for a bit, counted from the moment it first went (the
// reconnect attempts that fail in between don't start the count over).
const OFFLINE_AFTER_MS = 8000;
function scheduleOfflineEscalation(): void {
  if (offlineEscalateTimer !== null || syncOffline) return;
  offlineEscalateTimer = setTimeout(function () {
    offlineEscalateTimer = null;
    syncOffline = true;
    keepUnsent();
    setSyncIndicator('problem', 'You’re offline. Your changes are kept on this device and will be sent when you’re back online.');
  }, OFFLINE_AFTER_MS);
}
function cancelOfflineEscalation(): void {
  if (offlineEscalateTimer !== null) clearTimeout(offlineEscalateTimer);
  offlineEscalateTimer = null;
}

function isBusyEditing(): boolean {
  const openModal = ['cardModal', 'themeModal', 'manageFieldsModal', 'deleteModal', 'calendarEventModal', 'manageColumnChecklistModal'].some(function (id) {
    const el = document.getElementById(id);
    return el && el.classList.contains('show');
  });
  if (openModal) return true;

  // A Gantt/Calendar bar drag or resize in progress is just as disruptable
  // by a mid-gesture remote refresh as typing in a form field is: a remote
  // update replaces `jobs` with freshly-parsed objects and renderGantt()/
  // renderCalendar() tear down and rebuild every bar element — while the
  // in-progress drag's state (barMoveState.bar, task references, etc.)
  // still points at the pre-refresh DOM/objects. Left unguarded, dropping
  // the drag after that lands on stale objects instead of the fresh ones,
  // which can end up mutating the wrong task's dates entirely.
  // draggedCardId/draggedColId are the Board's own drag-in-progress flags
  // (set/cleared by handleCardDragStart/End, handleColumnDragStart/End) —
  // same idiom as the Gantt/Calendar flags above, added here so a remote
  // snapshot mid-drag can't rebuild the board out from under the user the
  // same way it already can't for a Gantt/Calendar drag.
  if (barMoveState || tickResizeState || barResizeState || calDragState || draggedCardId || draggedColId) return true;

  const active = document.activeElement as HTMLElement | null;
  if (active) {
    if (active.isContentEditable) return true;
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      // Only block if the focused input is actually inside the job form
      // (or the comments panel beside it, so a mid-draft comment isn't
      // disrupted by a remote refresh either)
      if (active.closest && (active.closest('#jobForm') || active.closest('#jobCommentsPanel'))) return true;
    }
  }
  return false;
}

let startingOver = false;
function handleRoomOpen(): void {
  socketOpenedSinceLastClose = true;
  refusedConnects = 0;
  gotAnything = false;
  // Someone else signed in on this page. What's here was made by the person
  // before: keep it for them and start clean.
  if (pageOwner() && signedInUser() !== pageOwner()) {
    startingOver = true;     // until the reload happens, listen to nothing
    keepUnsent();
    window.location.reload();
    return;
  }
  heardFromServer();
  sendPresenceUpdate();
  // Nothing is sent yet: first the server's snapshot is merged in, see
  // handleRoomMessage() in inbound.ts.
}
// The snapshot has been merged in. `sync`: what the server said it speaks.
export function connectionCaughtUp(sync: number): void {
  if (sync >= 3) answersPings = true;
  cancelOfflineEscalation();
  syncOffline = false;
  refreshSyncIndicator();
}

// ---- Is the connection really there? ----
// After sleep or a network change a socket can look open for minutes while
// nothing gets through. The server answers "ping" with "pong" by itself;
// if nothing at all is heard back in time, connect again. (A server from
// before sync version 3 may not answer; one that hasn't sent anything at all
// on this connection isn't there either.)
const PING_EVERY_MS = 25000;
const PONG_WITHIN_MS = 6000;
let lastHeard = 0;
let answersPings = false;
let gotAnything = false;   // on this connection
let pongTimer: ReturnType<typeof setTimeout> | null = null;
let lastTick = Date.now();

function heardFromServer(): void {
  lastHeard = Date.now();
  if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
}
export function checkConnection(): void {
  if (!roomSocket || roomSocket.readyState !== 1 || pongTimer) return;
  try { roomSocket.send('ping'); } catch (e) { /* the timer below deals with it */ }
  pongTimer = setTimeout(function () {
    pongTimer = null;
    if ((answersPings || !gotAnything) && roomSocket && roomSocket.reconnect) roomSocket.reconnect();
  }, PONG_WITHIN_MS);
}
function watchConnection(): void {
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkConnection(); });
  window.addEventListener('online', checkConnection);
  window.addEventListener('pageshow', function (e) { if (e.persisted) checkConnection(); });
  setInterval(function () {
    // A tick much later than planned: the computer was asleep.
    const slept = Date.now() - lastTick > 3000 + TICK_MS;
    lastTick = Date.now();
    if (slept || Date.now() - lastHeard >= PING_EVERY_MS || Date.now() < lastHeard) checkConnection();
  }, TICK_MS);
}
const TICK_MS = 5000;

// A connection the server refuses (e.g. this session was signed out by a
// password reset, or the account was removed) just fails: browsers don't
// expose the HTTP 401 behind a failed WebSocket, and the token still looks
// unexpired locally, so the reconnect loop would retry forever. After two
// attempts in a row that never opened, ask an ordinary endpoint whether the
// session is still valid; if it isn't, sign in again. At most once a minute,
// and a network error (plain offline) changes nothing.
let socketOpenedSinceLastClose = false;
let refusedConnects = 0;
let lastSessionCheckAt = 0;
function checkSessionAfterRefusedConnect(): void {
  if (Date.now() - lastSessionCheckAt < 60000) return;
  lastSessionCheckAt = Date.now();
  getSessionToken().then(function (token) {
    return fetch(API_BASE_URL + 'users/roster', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }) });
  }).then(function (res) {
    if (res.status === 401) {
      setStoredSessionToken(null);
      reauthenticateOnce(true);
    }
  }).catch(function () { /* offline or unreachable: keep retrying as usual */ });
}

function handleRoomClose(event?: { code?: number }): void {
  // Close code 4001 = the server force-closed this connection because an
  // admin changed our role/project assignment (see the Worker's
  // /internal/kick-user, called from handleUsersUpdate/handleUsersRemove).
  // The cached token still encodes the OLD permissions and buildRoomWsUrl()
  // would happily reuse it on a plain reconnect (getSessionToken() only
  // re-authenticates when the cached token is actually expired) — clearing
  // it here forces a fresh interactive login instead, so the reconnect
  // picks up real, current permissions (or correctly fails if removed).
  if (event && event.code === 4001) {
    setStoredSessionToken(null);
    reauthenticateOnce(true);
  } else if (!socketOpenedSinceLastClose && ++refusedConnects >= 2) {
    checkSessionAfterRefusedConnect();
  }
  socketOpenedSinceLastClose = false;
  if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
  connectionLost();
  // Escalate to the offline indicator on ANY close, not just one after a
  // previously-successful connection — a first-connection failure (cold
  // start, brief outage right at page load) used to leave the dot stuck on
  // "Connecting…" forever since roomEverConnected was still false.
  // scheduleOfflineEscalation() keeps counting from the first one, so
  // calling it unconditionally here is safe.
  if (roomEverConnected && !syncOffline) {
    setSyncIndicator('connecting', 'Reconnecting…');
  }
  scheduleOfflineEscalation();
}
function handleRoomSocketError(err: unknown): void {
  console.error('Room socket error', err);
}
function handleRoomSocketMessageEvent(event: { data: string }): void {
  if (startingOver) return;
  heardFromServer();
  gotAnything = true;
  if (event.data === 'pong') { answersPings = true; return; }
  try {
    handleRoomMessage(JSON.parse(event.data));
  } catch (err) {
    console.error('handleRoomMessage failed — a remote update may not have fully applied', err);
  }
}

async function setupRoomSync(): Promise<void> {
  initSyncIndicator();
  setSyncIndicator('connecting', 'Connecting…');

  try {

    // Bundled (package.json, pinned) rather than loaded from a CDN at run
    // time, so no third-party code runs in the app.
    roomSocket = new ReconnectingWebSocket(buildRoomWsUrl, [], { maxRetries: Infinity }) as any;
    roomSocket!.addEventListener('open', handleRoomOpen);
    roomSocket!.addEventListener('close', handleRoomClose);
    roomSocket!.addEventListener('error', handleRoomSocketError);
    roomSocket!.addEventListener('message', handleRoomSocketMessageEvent);

    watchConnection();
    // The browser says the network is gone: the socket may not have noticed.
    window.addEventListener('offline', checkConnection);

  } catch (err) {
    console.error('Room sync init failed:', err);
    setSyncIndicator('problem', 'Sync failed: ' + (err as Error).message);
  }
}

// Connected and caught up (used to refuse "New project" while offline).
function isSyncLive(): boolean {
  return isReady();
}

export {
  isSyncLive,
  initSyncIndicator,
  setSyncIndicator,
  refreshSyncIndicator,
  scheduleOfflineEscalation,
  cancelOfflineEscalation,
  isBusyEditing,
  handleRoomOpen,
  handleRoomClose,
  handleRoomSocketError,
  handleRoomSocketMessageEvent,
  setupRoomSync,
};

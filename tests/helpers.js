const path = require('path');
const { pathToFileURL } = require('url');

const APP_URL = pathToFileURL(path.resolve(__dirname, '..', process.env.TEAMSYNC_SITE || '', 'index.html')).toString();
const WORKER_ORIGIN = 'https://aps-planner-staging.production-db3.workers.dev';

function base64Url(str) {
  return Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Matches decodeSessionTokenPayload()/isSessionTokenUsable() in
// src/auth/session.ts — the client only ever checks `exp` locally, never
// the signature, so ".fakesig" is accepted as a locally-valid-looking
// token without needing the real ROOM_TOKEN_SECRET.
function fakeSessionToken({ username, displayName, role, assignedProjectId, ttlMs = 60 * 60 * 1000 }) {
  const payload = { username, displayName, role, assignedProjectId: assignedProjectId || null, exp: Date.now() + ttlMs };
  return base64Url(JSON.stringify(payload)) + '.fakesig';
}

// Seeds a locally-valid session BEFORE the page's own boot() runs, and
// mocks every Worker JSON endpoint with a generic 200 so boot doesn't 401
// itself back into the login overlay. Does NOT mock the /room WebSocket —
// callers that care about sync/offline behavior handle that themselves via
// page.routeWebSocket().
async function seedSession(page, { username = 'testadmin', displayName = 'Test Admin', role = 'admin', assignedProjectId = null } = {}) {
  const token = fakeSessionToken({ username, displayName, role, assignedProjectId });
  await page.addInitScript(([tok, user]) => {
    Element.prototype.requestPointerLock = () => {};
    localStorage.setItem('gantt_session_token_v1', tok);
    localStorage.setItem('gantt_username_v1', user);
  }, [token, username]);

  await page.route(WORKER_ORIGIN + '/**', (route) => {
    const url = route.request().url();
    if (url.includes('/room')) return route.abort(); // WS upgrades aren't HTTP-routable this way; real WS tests use routeWebSocket()
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  return token;
}

// Simulates a successful room connection that immediately delivers an
// (empty) snapshot — enough to satisfy applyRoomSnapshot()'s
// isFirstSnapshot path (hides #freshLoadOverlay, sets roomEverConnected)
// without needing a real Worker/Durable Object round trip.
async function mockRoomWebSocket(page) {
  await page.routeWebSocket(/\/room\?/, (ws) => {
    ws.send(JSON.stringify({ type: 'snapshot', projects: {} }));
  });
}

// A brand-new (empty) room starts with ONE project; tests about switching
// or linking between projects add a second one here, the way the app
// used to fabricate two (same starter jobs). Returns its id; the active
// project doesn't change.
async function addSecondProject(page, name = 'Second Co') {
  return page.evaluate((projectName) => {
    const id = 'project-test-' + genId();
    projects[id] = {
      id, name: projectName,
      jobs: JSON.parse(JSON.stringify(projects[activeProjectId].jobs)),
      boardColumns: JSON.parse(JSON.stringify(DEFAULT_BOARD_COLUMNS)),
      boardCards: [], calendarEvents: [], deletedIds: {}, fieldOptions: {},
      header: { title: projectName, subtitle: '', theme: '#3949ab', bgPhoto: null, boardBgPhoto: null },
    };
    saveProjects();
    updateProjectToggle();
    return id;
  }, name);
}

async function waitForGanttReady(page) {
  await page.waitForFunction(async () => {
    if (getActiveTab() !== 'gantt' || ganttFirstRender) return false;

    const panel = document.getElementById('panel-gantt');
    const body = document.getElementById('timelineBody');
    const grid = document.getElementById('timelineGrid');
    const header = document.getElementById('timelineHeader');
    const left = document.getElementById('leftBody');

    if (!panel?.classList.contains('active') ||
        !body?.clientWidth || !body.clientHeight ||
        !grid?.offsetWidth || !header?.querySelector('.day-header') ||
        !left) return false;

    await document.fonts.ready;

    function sample() {
      if (panel.querySelector('.gantt-bar-reorder')) return null;

      const transform = getComputedStyle(header).transform;
      const offset = transform === 'none'
        ? 0 : new DOMMatrixReadOnly(transform).m41;

      if (Math.abs(offset + body.scrollLeft) > 1 ||
          Math.abs(body.scrollTop - left.scrollTop) > 1) return null;

      const rect = body.getBoundingClientRect();
      return JSON.stringify([
        rect.x, rect.y, rect.width, rect.height,
        grid.offsetWidth, grid.offsetHeight,
        body.scrollLeft, body.scrollTop,
        header.offsetWidth, left.scrollTop
      ]);
    }

    const first = sample();
    if (!first) return false;

    for (let i = 0; i < 3; i++) {
      await new Promise(requestAnimationFrame);
      if (sample() !== first) return false;
    }
    return true;
  });
}

module.exports = { waitForGanttReady, APP_URL, WORKER_ORIGIN, fakeSessionToken, seedSession, mockRoomWebSocket, addSecondProject };

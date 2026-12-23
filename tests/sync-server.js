// The real room server (worker/src/room-do.ts) running inside the test, with
// each browser context joined to it through Playwright's WebSocket routing.
// So a two-browser test exercises the app's real sync code against the
// server's real rules, with no network and no Cloudflare runtime.
//
//   const room = new TestRoom();
//   const alice = await room.join(browser, { username: 'alice' });
//   alice.page ...           the app, connected
//   alice.drop()             connection lost; reconnects fail until restore()
//   alice.lose = (dir, msg)  return true to lose that one message
//   room.project(id)         what the server has stored
const fs = require('fs');
const path = require('path');
const { build } = require('esbuild');
const { expect } = require('@playwright/test');
const { APP_URL, seedSession } = require('./helpers');

// SYNC_TEST_WORKER_DIR: run against another copy of the worker's source
// (an older version of the server, say).
const WORKER_DIR = process.env.SYNC_TEST_WORKER_DIR || path.resolve(__dirname, '..', 'worker', 'src');

let roomClass = null;
async function loadRoomClass() {
  if (roomClass) return roomClass;
  const out = await build({
    entryPoints: [path.join(WORKER_DIR, 'room-do.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['cloudflare:*'], logLevel: 'silent',
  });
  const mod = { exports: {} };
  const stub = { DurableObject: class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }, WorkerEntrypoint: class {}, EmailMessage: class {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, (id) => (id.startsWith('cloudflare:') ? stub : require(id)));
  roomClass = mod.exports.ApsRoom;
  return roomClass;
}

class TestRoom {
  // olderServer: answers the way the server did before sync version 3.
  // refuseOldApps: the worker setting REFUSE_OLD_APPS.
  constructor({ olderServer = false, refuseOldApps = false } = {}) {
    this.olderServer = olderServer;
    this.env = { REFUSE_OLD_APPS: refuseOldApps ? 'on' : 'off' };
    this.sockets = [];
    this.clients = [];
    this.storageFails = false;
    this.queue = Promise.resolve();
    this.log = [];
  }

  async start() {
    if (this.room) return;
    const { makeFakeStorage } = await import('../worker/src/test-fakes.mjs');
    const Room = await loadRoomClass();
    const opts = {};
    Object.defineProperty(opts, 'putFails', { get: () => this.storageFails });
    this.fake = makeFakeStorage(opts);
    this.newRoom = () => new Room({ storage: this.fake.storage, getWebSockets: () => this.sockets, waitUntil() {}, setWebSocketAutoResponse() {} }, this.env);
    this.room = this.newRoom();
  }
  // The server restarts: memory gone, storage and connections kept.
  restart() { return this.run(async () => { this.room = this.newRoom(); }); }

  // An admin restores a backup: `projects` as the backup file has them
  // (worker/src/backup.ts sends them to this same address).
  restoreBackup(projects) {
    return this.run(async () => {
      const res = await this.room.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify({ projects }) }));
      expect(res.status).toBe(200);
    });
  }

  // "Delete all company data" (worker/src/compliance.ts), as far as the room goes.
  deleteEverything() {
    return this.run(async () => {
      const step = async (s, body) => { const r = await this.room.fetch(new Request('https://internal/internal/wipe' + s, { method: 'POST', body })); expect(r.status).toBe(200); };
      await step('?step=close');
      await step('');
      await step('?step=open', JSON.stringify({ at: Date.now(), user: 'admin', action: 'Deleted all company data' }));
    });
  }

  // One message at a time, like a Durable Object.
  run(fn) {
    const next = this.queue.then(fn);
    this.queue = next.catch((e) => { console.error('TestRoom', e); });
    return next;
  }
  async state() { return this.run(async () => JSON.parse(JSON.stringify(await this.room.loadRoomState()))); }
  async project(id) { const s = await this.state(); return s.projects[id || Object.keys(s.projects)[0]]; }

  // Something else than a browser changes the room (Claude, the hub, an app
  // version that isn't in this test).
  async send(msg, { username = 'server-side', role = 'admin' } = {}) {
    const answers = [];
    await this.run(() => this.room.webSocketMessage({
      deserializeAttachment: () => ({ username, displayName: username, role, assignedProjectId: null, connId: 'x', proto: 2, restore: (this.room.roomState && this.room.roomState.restoredAt) || 0 }),
      serializeAttachment() {}, close() {}, send: (t) => answers.push(JSON.parse(t)),
    }, JSON.stringify(msg)));
    return answers;
  }

  // Puts someone on jobs: below project admin that is what gets them a job at all.
  async addMember(username, cardIds, projectId = PROJECT) {
    const { boardCards } = await this.project(projectId);
    const cards = cardIds.map((id) => { const f = boardCards[id].customFields || {}; return Object.assign(boardCards[id], { customFields: Object.assign({}, f, { members: (f.members || []).concat(username) }) }); });
    const base = {};
    cards.forEach((c) => { base[c.id] = c.updatedAt || 0; });
    await this.send({ type: 'upsertProjectBatch', projectId, msgId: 'member' + Math.random(), jobs: [], boardCards: cards, calendarEvents: [], base: { jobs: {}, boardCards: base, calendarEvents: {} } });
  }

  // `web`: the app comes from a web address instead of a file. Now and then
  // Chrome shows a file:// page none of what a tab closed just before had
  // stored (measured under load: 17 of 380 times; from a web address 0 of 200),
  // so tests about what a closed tab leaves behind need this.
  async join(browser, { username, role = 'admin', context, assignedProjectId = null, web = false } = {}) {
    await this.start();
    const client = new TestClient(this, { username, role, assignedProjectId });
    client.context = context || await browser.newContext(web ? { serviceWorkers: 'block' } : {});
    client.url = web ? await serveApp(client.context) : APP_URL;
    this.clients.push(client);
    await client.open();
    return client;
  }
  async close() { for (const c of this.clients) await c.context.close().catch(() => {}); }
}

async function serveApp(context) {
  const origin = 'http://localhost:4599/', root = path.dirname(require('url').fileURLToPath(APP_URL));
  await context.route(origin + '**', (route) => {
    const file = path.join(root, decodeURIComponent(new URL(route.request().url()).pathname));
    return fs.existsSync(file) && fs.statSync(file).isFile() ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
  });
  return origin + 'index.html';
}

let connections = 0;
class TestClient {
  constructor(room, who) {
    Object.assign(this, who);
    this.room = room;
    this.online = true;
    this.lose = null;
    this.sent = [];      // everything the app sent, parsed
    this.received = [];
    this.connection = null;
    this.answersPings = true;
  }

  // startsClean: the page reloads itself as soon as it connects (a deletion).
  async open({ waitForLive = true, startsClean = false, beforeLoad } = {}) {
    this.page = await this.context.newPage();
    this.page.on('dialog', (d) => d.accept());
    await seedSession(this.page, { username: this.username, displayName: this.username, role: this.role, assignedProjectId: this.assignedProjectId });
    await this.page.routeWebSocket(/\/room\?/, (ws) => this.connect(ws));
    if (beforeLoad) await beforeLoad(this.page);
    await this.page.goto(this.url);
    if (startsClean) return;
    // Reconnect attempts follow each other quickly here (normally 1-10 s).
    await this.page.waitForFunction(() => !!window.roomSocket);
    await this.page.evaluate(() => Object.assign(roomSocket._options, { minReconnectionDelay: 50, maxReconnectionDelay: 100 }));
    if (waitForLive) await this.live();
  }
  async live() { await expect(this.page.locator('#syncDot .sync-pill-label')).toHaveText('Live', { timeout: 15000 }); }
  // Closed the way a person closes a tab: the page gets to save first.
  async closeTab() { await this.page.close({ runBeforeUnload: false }); }

  connect(ws) {
    if (!this.online) { ws.close({ code: 1001 }).catch(() => {}); return; }
    const client = this, room = this.room;
    const asked = new URL(ws.url()).searchParams, sync = this.oldApp ? 0 : Number(asked.get('sync')) || 0;
    if (room.room.isRefusedApp && room.room.isRefusedApp(this.role, sync)) { this.refused = (this.refused || 0) + 1; ws.close({ code: 1001 }).catch(() => {}); return; }
    let attachment = null;
    const server = {
      open: true,
      serializeAttachment(a) { attachment = JSON.parse(JSON.stringify(a)); },
      deserializeAttachment() { return attachment; },
      send(text) {
        if (!server.open) throw new Error('socket closed');
        let msg = JSON.parse(text);
        if (room.olderServer) { delete msg.sync; delete msg.restore; delete msg.items; delete msg.retry; text = JSON.stringify(msg); }
        if (client.lose && client.lose('down', msg)) return;
        client.received.push(msg);
        ws.send(text);
      },
      close(code) { client.disconnect(server, code || 1000); },
    };
    this.connection = { ws, server };
    ws.onMessage((raw) => {
      if (raw === 'ping') { if (client.answersPings && server.open) ws.send('pong'); return; }
      const msg = JSON.parse(raw);
      client.sent.push(msg);
      if (client.lose && client.lose('up', msg)) return;
      if (room.olderServer) { delete msg.base; delete msg.create; delete msg.exact; }
      room.run(() => (room.sockets.includes(server) ? room.room.webSocketMessage(server, JSON.stringify(msg)) : null));
    });
    ws.onClose(() => this.disconnect(server));
    room.run(async () => {
      room.sockets.push(server);
      const who = { username: this.username, displayName: this.username, role: this.role, assignedProjectId: this.assignedProjectId, connId: 'c' + (++connections), proto: 2, sync, wiped: Number(asked.get('wiped')) || 0 };
      if (room.room.welcome) await room.room.welcome(server, who);
      else { server.serializeAttachment(who); server.send(JSON.stringify({ type: 'snapshot', projects: (await room.room.loadRoomState()).projects })); }
    });
  }
  disconnect(server, code) {
    if (!server.open) return;
    server.open = false;
    this.room.sockets = this.room.sockets.filter((s) => s !== server);
    if (this.connection && this.connection.server === server) { this.connection.ws.close({ code: code || 1001 }).catch(() => {}); this.connection = null; }
  }
  drop() { this.online = false; if (this.connection) this.disconnect(this.connection.server); }
  async restore() { this.online = true; await this.page.evaluate(() => roomSocket.reconnect()); await this.live(); }

  batches() { return this.sent.filter((m) => m.type === 'upsertProjectBatch'); }
  label() { return this.page.locator('#syncDot .sync-pill-label').innerText(); }
  notices() { return this.page.locator('.sync-notice').allInnerTexts(); }
  // Nothing of this person's queued, sent-and-unanswered, or still kept on the device (also
  // not by a tab closed a moment ago, which is picked up once it's gone).
  async settled() {
    await expect.poll(() => this.page.evaluate((me) => { flushPendingRoomPush(); return !hasPendingWriteForProject(activeProjectId) && !Object.keys(localStorage).some((k) => k.startsWith('aps-planner:unsent:') && JSON.parse(localStorage.getItem(k)).user === me); }, this.username), { timeout: 15000, intervals: [50, 100, 200] }).toBe(true);
    await this.live();
  }
}

// Everyone has nothing left to send and shows the same project as the
// server: jobs, cards, events and fields, compared as data.
async function expectSame(room, clients, projectId) {
  let last = null;
  await expect.poll(async () => {
    for (const c of clients) await c.page.evaluate(() => flushPendingRoomPush());
    const views = [];
    const server = await room.project(projectId);
    views.push(plain(server.name, server.header, server.boardColumns, Object.values(server.jobs), Object.values(server.boardCards), Object.values(server.calendarEvents)));
    for (const c of clients) {
      const p = await c.page.evaluate((id) => ({ p: JSON.parse(JSON.stringify(projects[id || activeProjectId])), busy: hasPendingWriteForProject(id || activeProjectId) }), projectId);
      if (p.busy) return 'still sending';
      views.push(plain(p.p.name, p.p.header, p.p.boardColumns, p.p.jobs, p.p.boardCards, p.p.calendarEvents || []));
    }
    last = views;
    const different = views.findIndex((v) => v !== views[0]);
    return different === -1 ? 'same' : firstDifference(views[0], views[different], different);
  }, { timeout: 20000, intervals: [100, 200, 300, 500] }).toBe('same');
  return last;
}
function firstDifference(a, b, who) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return 'client ' + who + ' differs: server ' + a.slice(Math.max(0, i - 80), i + 80) + ' | client ' + b.slice(Math.max(0, i - 80), i + 80);
}
function plain(name, header, columns, jobs, cards, events) {
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
  const list = (items) => items.map(sorted).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
  const h = header || {};
  return JSON.stringify({ name, header: [h.title, h.subtitle || ''], columns: (columns || []).map((c) => [c.id, c.label]), jobs: list(jobs), cards: list(cards), events: list(events) });
}

// A small room with real-looking jobs, dated far ahead so no stage changes
// on its own while a test runs.
const PROJECT = 'project-sync-test';
function seedMessage() {
  const columns = ['Design', 'Cut', 'Panel', 'Deliver'].map((label) => ({ id: label.toLowerCase(), label, color: '#579dff' }));
  const job = (id, name, month) => ({
    id, name, color: '#1e88e5', archived: false, order: Number(id.slice(3)) - 1, notes: '', comments: [],
    tasks: columns.map((c, i) => ({ id: id + '-' + c.id, name: c.label, columnId: c.id, start: `2035-${month}-0${i * 2 + 1}`, finish: `2035-${month}-0${i * 2 + 2}`, notes: '', color: c.color, order: i })),
  });
  const card = (jobId, title) => ({
    id: 'card-' + jobId, jobId, phaseId: null, title, description: '', due: '', color: '#1e88e5', column: 'design', columnEnteredAt: 1, manualColumn: null, manualColumnUntil: null,
    customFields: {}, attachments: [], checklists: { design: [{ id: 'chk-1', text: 'Check plans', done: false, assignee: '' }, { id: 'chk-2', text: 'Order', done: false, assignee: '' }] },
  });
  return {
    columns,
    batch: {
      type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'seed-1', name: 'Test Co', create: true, base: { jobs: {}, boardCards: {}, calendarEvents: {} },
      header: { title: 'Test Co', subtitle: '', theme: '#3949ab' },
      jobs: [job('job1', 'Smith Garage', '03'), job('job2', 'Lake House', '04'), job('job3', 'Barn', '05')],
      boardCards: [card('job1', 'Smith Garage'), card('job2', 'Lake House'), card('job3', 'Barn')],
      calendarEvents: [{ id: 'ev1', title: 'Safety meeting', start: '2035-03-05', time: '', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'everyone', visibleMembers: [], createdBy: '' }],
    },
  };
}
async function seededRoom(opts) {
  const room = new TestRoom(opts);
  await room.start();
  const seed = seedMessage();
  await room.send(seed.batch);
  await room.send({ type: 'setBoardColumns', projectId: PROJECT, msgId: 'seed-2', value: seed.columns, baseFieldRevision: 0, exact: true });
  return room;
}

module.exports = { TestRoom, seededRoom, expectSame, PROJECT };

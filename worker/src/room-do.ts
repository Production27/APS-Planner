// --- THE DURABLE OBJECT — ApsRoom manages a single room's WebSocket
// connections, presence, and synced state (see room-state.ts for the
// reducer logic this delegates to). ---
import { resolveIdentityFromToken } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import {
  emptyRoomState, MESSAGE_TIER_REQUIREMENTS,
  filterRoomStateForAttachment, filterUpsertProjectBatchByTier, applyMessage,
  computeRoomDelta, filterRoomDeltaForAttachment, restoredState, needsCurrentApp, withAllProjectParts
} from './room-state.ts';
import { seesEverything } from './visibility.ts';
import { readItemizedRoom, writeFullRoom, writeRoomChange, migrateLegacyRoom, LEGACY_KEY } from './room-storage.ts';
import type { KvStorage } from './room-storage.ts';
import { writeHub, readHub, hubFolders } from './hub.ts';
import type { HubJob } from './hub.ts';
import { writeReport, readReport } from './report.ts';
import type { DailyReport } from './report.ts';
import { putMail, listMail, doneMail } from './claude-mail.ts';
import { writeSaw, readSaws } from './saw.ts';
import { cutStarts, progressRequest } from './progress.ts';
import { builtRequest } from './built.ts';
import { centralDay } from './central-day.ts';
import { stageMoves } from './stage-day.ts';
import { backupRows } from './backup-rows.ts';
import { attachmentsRequest } from './attachment-files.ts';
import { CLOSED_KEY, WIPED_KEY, DeletionDesk } from './closing.ts';
import type { Closure, DeletionOp } from './closing.ts';
import { AccountStore } from './accounts.ts';
import type { AccountOp } from './accounts.ts';
import type { SawJob } from './saw.ts';
import type { InMail } from './claude-mail.ts';
import type { UpsertProjectBatchMessage } from './room-state.ts';
import type { RoomState, RoomMessage, Attachment } from './types.ts';
import type { RoomDelta } from './room-state.ts';
import { SYNC_KINDS, SYNC_VERSION } from './sync-wire.ts';
import type { AckMessage, ItemResult, WireItem } from './sync-wire.ts';
import { describeChange, auditKey, AUDIT_PREFIX, AUDIT_RETENTION_DAYS } from './audit.ts';
import type { AuditEntry } from './audit.ts';

// A presence entry is dropped from the broadcast if its connection hasn't
// been heard from in this long — well above the client's heartbeat (once a
// minute; 25 seconds in older ones) so a couple of missed beats
// (backgrounded tab, brief network hiccup) don't cause a false prune.
const PRESENCE_STALE_MS = 180 * 1000;

function describeRoom(state: RoomState): string {
  const ps = Object.values(state.projects || {});
  const count = (k: 'jobs' | 'boardCards' | 'calendarEvents') => ps.reduce((n, p) => n + Object.keys(p[k] || {}).length, 0);
  return ps.length + ' projects, ' + count('jobs') + ' jobs, ' + count('boardCards') + ' cards, ' + count('calendarEvents') + ' events';
}

// Connections that get the same bytes: project admins of the same project(s)
// see the same, everyone else has a view of their own (visibility.ts).
function scopeKey(a: Attachment | null): string {
  if (!a) return '*';
  const project = a.role === 'admin' ? '' : a.assignedProjectId || '';
  return JSON.stringify([project, a.role, seesEverything(a) ? null : a.username]);
}

// What serializeAttachment()/deserializeAttachment() actually stores on
// each WebSocket — the connect-time identity plus presence fields that
// get updated on every setPresence heartbeat.
interface RoomAttachment extends Attachment {
  view: string | null;
  projectId: string | null;
  sessionId?: string | null;
  lastSeen?: number;
  // Sync protocol the client said it speaks (the "proto" query param on
  // the WebSocket URL). 2 = accepts {type:'delta'} messages after every
  // write; absent/1 = older client, still gets a full snapshot each time.
  proto?: number;
  // The sync version it speaks (sync-wire.ts); 0 = an app from before that.
  sync?: number;
  // The client's address at connect time, for the audit trail.
  ip?: string;
  // The backup restore that was the latest one when this app connected.
  restore?: number;
  // Set for writes that arrive through an integration rather than the app
  // ("Claude" for the connector, see worker/src/mcp/); added to each audit row.
  via?: string;
  // The "delete all company data" this app started clean after (see wipedAt below).
  wiped?: number;
}

export interface ApplyAsUserResult {
  ok: boolean;
  changed: boolean;
  error?: string;
  // With error: nothing is wrong with the write itself, sending it again may work.
  retry?: boolean;
  rejected?: { reason: string; currentFieldRevision?: number };
  ack?: AckMessage;
}

// Snapshots say which sync version this server speaks, and leave out what
// is only the server's own bookkeeping.
function snapshotPayload(state: RoomState, attachment: Attachment | null, wipedAt: number): string {
  const scoped = filterRoomStateForAttachment(state, attachment);
  const projects: RoomState['projects'] = {};
  Object.keys(scoped.projects).forEach((pid) => { projects[pid] = Object.assign({}, scoped.projects[pid], { recentMsgIds: undefined }); });
  return JSON.stringify({ type: 'snapshot', sync: SYNC_VERSION, restore: state.restoredAt || 0, wiped: wipedAt || undefined, projects });
}
function deltaPayload(delta: RoomDelta, attachment: Attachment | null, prev: RoomState, next: RoomState): string | null {
  const scoped = filterRoomDeltaForAttachment(delta, attachment, prev, next);
  if (!scoped) return null;
  const projects: RoomDelta['projects'] = {};
  Object.keys(scoped.projects).forEach((pid) => {
    const d = Object.assign({}, scoped.projects[pid], { recentMsgIds: undefined });
    if (d.replace) d.replace = Object.assign({}, d.replace, { recentMsgIds: undefined });
    projects[pid] = d;
  });
  return JSON.stringify({ type: 'delta', projects });
}
// What the role filter dropped from an older app's batch, so the ack covers
// every item it was sent.
function refusedByRole(sent: UpsertProjectBatchMessage, kept: UpsertProjectBatchMessage): ItemResult[] {
  const out: ItemResult[] = [];
  SYNC_KINDS.forEach((kind) => {
    const left = (kept[kind] || []) as unknown as WireItem[];
    ((sent[kind] || []) as unknown as WireItem[]).forEach((it) => { if (left.indexOf(it) === -1) out.push({ kind, id: String(it && it.id), status: 'refused', reason: 'role' }); });
  });
  return out;
}

// A connector write: an ordinary room message plus an optional
// precondition on what it edits (see applyMcpMessages()): the version the
// job and/or the board card had when it was read, or `absent` for a job
// being created.
export interface WriteExpectation { projectId: string; jobId?: string; updatedAt?: number; absent?: boolean; cardId?: string | number; cardUpdatedAt?: number }
export type McpMessage = RoomMessage & { expect?: WriteExpectation };

function expectationFails(project: RoomState['projects'][string] | undefined, expect: WriteExpectation): boolean {
  const own = <T>(map: Record<string, T> | undefined, id: string): T | undefined => (map && Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined);
  if (expect.jobId !== undefined) {
    const job = own(project && project.jobs, expect.jobId);
    if (expect.absent) return !!job || !!(project && project.deletedIds && project.deletedIds[expect.jobId]);
    if (!job || (job.updatedAt || 0) !== (expect.updatedAt || 0)) return true;
  }
  if (expect.cardId !== undefined) {
    const card = own(project && project.boardCards, String(expect.cardId));
    if (!card || (card.updatedAt || 0) !== (expect.cardUpdatedAt || 0)) return true;
  }
  return false;
}

const MCP_RATE_PREFIX = 'mcp-rate|';

// What /internal/mcp-read sends back: the caller's scoped view, minus the
// parts the connector never reads and that can be large (logo images,
// calendar events, the activity log, tombstones).
export function slimForConnector(state: RoomState): RoomState {
  const out: RoomState = { projects: {} };
  Object.keys(state.projects || {}).forEach((pid) => {
    const p = state.projects[pid];
    const header = Object.assign({}, p.header || {});
    delete header.logo;
    out.projects[pid] = Object.assign({}, p, { header, calendarEvents: {}, activityLog: [], deletedIds: {} });
  });
  return out;
}

// Durable Object storage accepts at most 128 keys per put/delete call.
const STORAGE_BATCH = 128;
const AUDIT_PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;
const AUDIT_LIST_MAX = 5000;

export class ApsRoom {
  state: DurableObjectState;
  env: Env;
  roomState: RoomState | null;
  accounts: AccountStore;
  deletion: DeletionDesk;
  auditSeq = 0;
  lastAuditPruneAt = 0;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.roomState = null;
    this.accounts = new AccountStore(state.storage as unknown as KvStorage, env.USERS_KV, (ms) => {
      if (this.state.storage.setAlarm) this.state.storage.setAlarm(Date.now() + ms).catch((e) => console.error('Account retry not set:', e));
    });

    this.deletion = new DeletionDesk(state.storage, env.USERS_KV);

    if (typeof WebSocketRequestResponsePair !== 'undefined' && this.state.setWebSocketAutoResponse) {
      this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  // Storage layout — see room-storage.ts. `legacyLayout` is true only if
  // this room is still on the old single-value layout because migrating
  // it failed verification; it then keeps working exactly as before.
  legacyLayout = false;

  // One shared load per instance: two sockets connecting at the same
  // moment must not both run the migration.
  private loading: Promise<RoomState> | null = null;

  async loadRoomState(): Promise<RoomState> {
    if (this.roomState) return this.roomState;
    if (!this.loading) {
      this.loading = this.loadRoomStateOnce().finally(() => { this.loading = null; });
    }
    return this.loading;
  }

  private async loadRoomStateOnce(): Promise<RoomState> {
    if (this.roomState) return this.roomState;
    const storage = this.state.storage as unknown as KvStorage;
    const itemized = await readItemizedRoom(storage);
    if (itemized) {
      this.roomState = withAllProjectParts(itemized);
      // One line per room load (Durable Objects restart on deploys and
      // after going idle) — confirms which layout is live and how big.
      console.log('Room loaded (per-item layout): ' + describeRoom(itemized));
      return this.roomState;
    }
    const legacy = await storage.get<RoomState>(LEGACY_KEY);
    if (!legacy) {
      this.roomState = emptyRoomState();
      await writeFullRoom(storage, this.roomState);
      return this.roomState;
    }
    const result = await migrateLegacyRoom(storage, legacy);
    if (result.ok) {
      console.log('Room storage migrated to per-item layout:', JSON.stringify(result));
      this.roomState = withAllProjectParts((await readItemizedRoom(storage)) as RoomState);
    } else {
      console.error('Room storage migration failed — staying on the single-value layout:', JSON.stringify(result));
      this.legacyLayout = true;
      this.roomState = legacy;
    }
    return this.roomState;
  }

  // Saves the change from `prev` to the current roomState. Per-item layout:
  // only the entries that write touched. Legacy layout: the whole value,
  // as before.
  // `delta` is what changed, when the caller has already worked it out.
  async persist(prev: RoomState | null, delta?: RoomDelta | null): Promise<void> {
    const storage = this.state.storage as unknown as KvStorage;
    if (this.legacyLayout) {
      await storage.put({ [LEGACY_KEY]: this.roomState });
      return;
    }
    const next = this.roomState as RoomState;
    if (delta === undefined) delta = prev ? computeRoomDelta(prev, next) : null;
    if (prev && !delta) return;
    if (delta) await writeRoomChange(storage, next, delta);
    else await writeFullRoom(storage, next);
  }

  // ---- Audit trail (see audit.ts) ----
  async appendAudit(entries: AuditEntry[]): Promise<void> {
    if (!entries.length) return;
    const keys = Object.create(null) as Record<string, AuditEntry>;
    entries.forEach((e) => {
      keys[auditKey(e.at, (++this.auditSeq).toString(36) + '-' + Math.random().toString(36).slice(2, 6))] = e;
    });
    const all = Object.keys(keys);
    for (let i = 0; i < all.length; i += STORAGE_BATCH) {
      const chunk: Record<string, AuditEntry> = {};
      all.slice(i, i + STORAGE_BATCH).forEach((k) => { chunk[k] = keys[k]; });
      await this.state.storage.put(chunk);
    }
    await this.pruneAudit();
  }

  async pruneAudit(): Promise<void> {
    const now = Date.now();
    if (now - this.lastAuditPruneAt < AUDIT_PRUNE_EVERY_MS) return;
    this.lastAuditPruneAt = now;
    const cutoff = now - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const old = await this.state.storage.list({ prefix: AUDIT_PREFIX, end: auditKey(cutoff, ''), limit: 1000 });
    const keys = Array.from(old.keys());
    for (let i = 0; i < keys.length; i += STORAGE_BATCH) await this.state.storage.delete(keys.slice(i, i + STORAGE_BATCH));
  }

  // Entries with from <= at <= to, oldest first, a page at a time: pass
  // the returned cursor back as `after` for the next page (null when done).
  async listAudit(from: number, to: number, after: string | null, limit: number): Promise<{ entries: AuditEntry[]; cursor: string | null }> {
    const n = Math.max(1, Math.min(AUDIT_LIST_MAX, limit || AUDIT_LIST_MAX));
    const opts: DurableObjectListOptions = { prefix: AUDIT_PREFIX, end: auditKey(to + 1, ''), limit: n };
    if (after) opts.startAfter = after; else opts.start = auditKey(from, '');
    const rows = await this.state.storage.list<AuditEntry>(opts);
    const keys = Array.from(rows.keys());
    return { entries: Array.from(rows.values()), cursor: keys.length === n ? keys[keys.length - 1] : null };
  }

  // Closed while all company data is deleted (closing.ts, compliance.ts):
  // only the deletion itself is answered. Kept in storage, so it outlives a
  // restart. undefined = not looked yet.
  private closed: Closure | null | undefined = undefined;
  private async isClosed(): Promise<boolean> {
    if (this.closed === undefined) {
      this.wipedAt = (await this.state.storage.get<number>(WIPED_KEY)) || 0;
      const row = await this.state.storage.get<Closure>(CLOSED_KEY);
      this.closed = row && typeof row.id === 'string' ? row : null;
    }
    return !!this.closed;
  }
  private dropConnections(): void {
    for (const ws of this.state.getWebSockets()) { try { ws.close(4002, 'Company data deleted'); } catch (e) {} }
  }

  // When all company data was last deleted (0 = never). A browser that was open
  // or offline then still holds the old jobs, and an app that finds an empty
  // room fills it with what it has. So from then on a change is only taken
  // from an app that says it started clean since: it sends this number back
  // when it connects, and gets it with every snapshot (SnapshotMessage.wiped).
  // Read with the lock above, before anything else is answered.
  private wipedAt = 0;

  // One step at a time, called by runDueDeletion() with the id of the request:
  // close (the mailbox; the room closes itself as the deletion starts); empty
  // (no step named) as often as needed; left = how many rows there are; open
  // again, for the room with the one audit entry that says what happened.
  private async wipe(step: string | null, request: Request): Promise<Response> {
    const storage = this.state.storage;
    const answer = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    const { id = '', ...entry } = await request.json().catch(() => ({})) as Partial<AuditEntry> & { id?: string };
    await this.isClosed();
    if (step === 'left') return answer({ left: Array.from((await storage.list({ limit: 2 })).keys()).filter((k) => k !== CLOSED_KEY).length });
    if (step === 'close') {
      await storage.put(CLOSED_KEY, { id });
      this.closed = { id };
      this.dropConnections();
      return answer({ success: true });
    }
    if (step === 'open') {
      if (typeof entry.action === 'string') {
        await this.appendAudit([entry as AuditEntry]);
        await storage.put(WIPED_KEY, entry.at);
        this.wipedAt = entry.at as number;
      }
      if (this.closed) await storage.delete(CLOSED_KEY);
      this.closed = null;
      return answer({ success: true });
    }
    // Never without the deletion that closed it.
    if (!this.closed || this.closed.id !== id) return new Response('Not closed for this deletion', { status: 409 });
    this.dropConnections();
    if (storage.deleteAlarm) await storage.deleteAlarm();
    await storage.deleteAll();
    await storage.put(CLOSED_KEY, this.closed);
    this.roomState = null;
    this.legacyLayout = false;
    return answer({ success: true });
  }

  // The only use of the alarm: account changes KV didn't take (accounts.ts).
  async alarm(): Promise<void> {
    if (!(await this.isClosed())) await this.accounts.run({ op: 'flush' });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Only ever called by runDueDeletion() (compliance.ts) once a scheduled
    // deletion's date has passed: removes all project data and the audit
    // trail, and disconnects everyone.
    if (url.pathname === '/internal/wipe' && request.method === 'POST') {
      return this.wipe(url.searchParams.get('step'), request);
    }
    // Scheduling, cancelling and starting that deletion (closing.ts).
    if (url.pathname === '/internal/deletion' && request.method === 'POST') {
      const out = await this.deletion.run(await request.json() as DeletionOp).finally(() => { this.closed = undefined; });
      if (await this.isClosed()) this.dropConnections();
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }
    if (await this.isClosed()) return new Response('Closed: all company data is being deleted', { status: 503 });

    if (url.pathname === '/internal/ping') {
      return new Response('ok');
    }

    // Maintenance mode was turned on or off (maintenance.ts): tell every open app.
    if (url.pathname === '/internal/maintenance' && request.method === 'POST') {
      const payload = JSON.stringify({ type: 'maintenance', status: await request.json() });
      for (const ws of this.state.getWebSockets()) { try { ws.send(payload); } catch (e) { /* dead socket */ } }
      return new Response('ok');
    }

    // Account changes, one at a time (accounts.ts).
    if (url.pathname === '/internal/account' && request.method === 'POST') {
      const out = await this.accounts.run(await request.json() as AccountOp);
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    // Which attached files are in use (attachment-files.ts).
    if (url.pathname === '/internal/attachments' && request.method === 'POST') {
      const out = await attachmentsRequest(this.state.storage as unknown as KvStorage, await this.loadRoomState(), await request.json());
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    // The rows a backup keeps besides the projects (backup-rows.ts).
    if (url.pathname === '/internal/backup-rows' && request.method === 'POST') {
      const res = await backupRows(this.state.storage as unknown as KvStorage, await request.json());
      return new Response(JSON.stringify(res.data), { status: res.status, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/audit' && request.method === 'POST') {
      let body: { entries?: AuditEntry[] };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      const entries = (Array.isArray(body.entries) ? body.entries : []).filter((e) => e && typeof e.action === 'string');
      await this.appendAudit(entries.map((e) => Object.assign({}, e, { at: typeof e.at === 'number' ? e.at : Date.now() })));
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/audit-list') {
      const from = Number(url.searchParams.get('from')) || 0;
      const to = Number(url.searchParams.get('to')) || Date.now();
      const page = await this.listAudit(from, to, url.searchParams.get('after'), Number(url.searchParams.get('limit')) || AUDIT_LIST_MAX);
      return new Response(JSON.stringify(page), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/export') {
      const roomState = await this.loadRoomState();
      return new Response(JSON.stringify(roomState), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/import' && request.method === 'POST') {
      let imported: RoomState;
      try {
        imported = await request.json();
      } catch (e) {
        return new Response(JSON.stringify({ error: 'invalid JSON body' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      if (!imported || typeof imported !== 'object' || typeof imported.projects !== 'object') {
        return new Response(JSON.stringify({ error: 'expected { projects: {...} }' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const previousState = await this.loadRoomState();
      this.roomState = restoredState(previousState, withAllProjectParts(imported));
      try {
        await this.persist(null);
      } catch (e) {
        this.roomState = previousState;
        console.error('Failed to persist imported room state:', e);
        return new Response(JSON.stringify({ error: 'Failed to save imported state' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      this.broadcastSnapshot();
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }

    // Called by handleUsersUpdate()/handleUsersRemove() (plain HTTP
    // handlers with no access to this DO's live sockets otherwise) right
    // after a role/project/removal change actually lands in KV — force-
    // closes that user's connection(s) so a stale role can't just keep
    // working until the token's own 24h expiry. Closing alone isn't
    // enough to fix stale permissions on its own (a plain reconnect would
    // just resend the same still-valid, now-stale token) — the client's
    // handleRoomClose() is what turns this specific close code into a
    // forced re-login instead of a silent reconnect.
    if (url.pathname === '/internal/kick-user' && request.method === 'POST') {
      const targetUsername = url.searchParams.get('username') || '';
      let kicked = 0;
      for (const ws of this.state.getWebSockets()) {
        const a = ws.deserializeAttachment() as RoomAttachment | null;
        if (a && a.username === targetUsername) {
          try { ws.close(4001, 'Permissions changed — please sign in again'); } catch (e) {}
          kicked++;
        }
      }
      return new Response(JSON.stringify({ success: true, kicked }), { headers: { 'Content-Type': 'application/json' } });
    }

    // The Claude connector (worker/src/mcp/tools.ts). Like every route
    // above, reachable only through this object's stub: the Worker forwards
    // nothing from outside except the /room WebSocket upgrade. The Worker
    // builds `attachment` from the account as it is right now (getUser).
    if (url.pathname === '/internal/mcp-read' && request.method === 'POST') {
      let body: { attachment?: RoomAttachment };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.attachment || typeof body.attachment.username !== 'string') return new Response('missing attachment', { status: 400 });
      const roomState = await this.loadRoomState();
      return new Response(JSON.stringify(slimForConnector(filterRoomStateForAttachment(roomState, body.attachment))), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/mcp-apply' && request.method === 'POST') {
      let body: { attachment?: RoomAttachment; messages?: McpMessage[] };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.attachment || typeof body.attachment.username !== 'string' || !Array.isArray(body.messages)) return new Response('missing attachment or messages', { status: 400 });
      const out = await this.applyMcpMessages(body.attachment, body.messages);
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    // The hub job record (hub.ts): what the job folders show, sent by the
    // office PC (POST /hub/sync, checked in the Worker) and read by the
    // connector's job_status tool. Kept under its own 'hub|' prefix.
    if (url.pathname === '/internal/hub-put' && request.method === 'POST') {
      let body: { meta?: { scannedAt: string; source: string }; jobs?: HubJob[] };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.meta || !Array.isArray(body.jobs)) return new Response('missing meta or jobs', { status: 400 });
      await writeHub(this.state.storage as unknown as KvStorage, body.meta, body.jobs, Date.now());
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/hub-read' && request.method === 'POST') {
      const snap = await readHub(this.state.storage as unknown as KvStorage);
      return new Response(JSON.stringify(snap), { headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/hub-folders' && request.method === 'POST') {
      return new Response(JSON.stringify(await hubFolders(this.state.storage as unknown as KvStorage)), { headers: { 'Content-Type': 'application/json' } });
    }
    // Moves every card whose dates have reached another stage (stage-day.ts).
    if (url.pathname === '/internal/stage-day' && request.method === 'POST') {
      return new Response(JSON.stringify({ moved: await this.catchUpStages() }), { headers: { 'Content-Type': 'application/json' } });
    }
    // How far along each job is (progress.ts), worked out here from what `user` may see.
    if (url.pathname === '/internal/progress' && request.method === 'POST') {
      const body = await request.json() as { user: RoomAttachment; names?: boolean };
      const seen = filterRoomStateForAttachment(await this.loadRoomState(), body.user);
      const out = await progressRequest(this.state.storage as unknown as KvStorage, seen, body.user, !!body.names, centralDay(Date.now()));
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    // Panels built (built.ts): the Built page's reads and taps.
    if (url.pathname === '/internal/built' && request.method === 'POST') {
      let body: Record<string, unknown>;
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      const today = centralDay(Date.now());
      const res = await builtRequest(this.state.storage as unknown as KvStorage, filterRoomStateForAttachment(await this.loadRoomState(), body.user as Attachment), body, today);
      return new Response(JSON.stringify(res.data), { status: res.status, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.pathname === '/internal/saw-list') {
      const saws = await readSaws(this.state.storage as unknown as KvStorage);
      // which saw jobs landed on a job folder (the rest matched no design file)
      const hub = await readHub(this.state.storage as unknown as KvStorage, { plans: false });
      const matched: Record<string, string> = {};
      hub.jobs.forEach((h) => (h.cut || []).forEach((c) => { matched[c.job.toLowerCase()] = (h.po ? h.po + ' ' : '') + h.name; }));
      return new Response(JSON.stringify({ saws, matched }), { headers: { 'Content-Type': 'application/json' } });
    }
    // Cut progress from a saw (saw.ts), one row per saw under 'saw|'.
    if (url.pathname === '/internal/saw-put' && request.method === 'POST') {
      let body: { saw?: string; jobs?: SawJob[] };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.saw || !Array.isArray(body.jobs)) return new Response('missing saw or jobs', { status: 400 });
      await writeSaw(this.state.storage as unknown as KvStorage, body.saw, body.jobs, Date.now());
      // A saw made its first cut on a job that is not in Cut yet by its dates: pull the Cut start
      // to that day (progress.ts cutStarts). Never lets a problem here fail the saw's report.
      let moved = 0;
      try {
        const hub = await readHub(this.state.storage as unknown as KvStorage, { plans: false });
        const today = centralDay(Date.now());
        const roomState = await this.loadRoomState();
        const who = { username: 'saw-report', displayName: body.saw + ' (saw report)', role: 'editor', assignedProjectId: null, ip: 'saw-report', via: 'Saw report', seesAll: true, view: null, projectId: null } as unknown as RoomAttachment;
        for (const m of cutStarts(roomState.projects || {}, hub.jobs, today)) {
          m.job.updatedAt = Math.max(Date.now(), m.before + 1);
          const res = await this.commitAsUser([
            { type: 'upsertJob', projectId: m.projectId, job: m.job, expect: { projectId: m.projectId, jobId: String(m.job.id), updatedAt: m.before } },
            { type: 'logActivity', projectId: m.projectId, what: m.what },
          ] as McpMessage[], who, { expect: true, requireAll: true });
          if (res.changed) moved++;
        }
      } catch (e) { console.error('saw-put: cut start:', e); }
      return new Response(JSON.stringify({ success: true, moved }), { headers: { 'Content-Type': 'application/json' } });
    }

    // Claude's morning report (report.ts), under its own 'rep|' prefix.
    if (url.pathname === '/internal/report-put' && request.method === 'POST') {
      let body: { report?: DailyReport };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.report || typeof body.report.date !== 'string') return new Response('missing report', { status: 400 });
      await writeReport(this.state.storage as unknown as KvStorage, body.report);
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/report-read' && request.method === 'POST') {
      let body: { date?: string } = {};
      try { body = await request.json(); } catch (e) { /* no body = the newest */ }
      const out = await readReport(this.state.storage as unknown as KvStorage, body && body.date);
      return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
    }

    // Claude's mailbox (claude-mail.ts). Only ever called on the separate
    // 'aps-claude-mail' instance, whose sockets are the office PC's listener.
    if (url.pathname === '/internal/mail-put' && request.method === 'POST') {
      let body: { mail?: InMail };
      try { body = await request.json(); } catch (e) { return new Response('bad json', { status: 400 }); }
      if (!body.mail || typeof body.mail.id !== 'string') return new Response('missing mail', { status: 400 });
      await putMail(this.state.storage as unknown as KvStorage, body.mail);
      for (const ws of this.state.getWebSockets()) { try { ws.send('{"type":"mail"}'); } catch (e) { /* dead socket */ } }
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/mail-list' && request.method === 'POST') {
      return new Response(JSON.stringify({ mail: await listMail(this.state.storage as unknown as KvStorage) }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/mail-done' && request.method === 'POST') {
      let body: { id?: string } = {};
      try { body = await request.json(); } catch (e) { /* nothing to do */ }
      await doneMail(this.state.storage as unknown as KvStorage, String(body.id || ''));
      return new Response(JSON.stringify({ success: true }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/internal/mail-listen' && request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ mail: true, username: 'office-pc', displayName: 'Office PC', role: 'viewer', assignedProjectId: null, view: null, projectId: null });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (request.headers.get('Upgrade') === 'websocket') {
      return this.handleWebSocketUpgrade(request);
    }

    return new Response('Not found', { status: 404 });
  }

  async handleWebSocketUpgrade(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    const identity = await resolveIdentityFromToken(this.env, token, async (u) => (await this.accounts.current(u)).user);
    if (!identity) {
      return new Response('Unauthorized', { status: 401 });
    }
    if (this.isRefusedApp(identity.role as string, Number(url.searchParams.get('sync')) || 0)) {
      return new Response('This version of TeamSync is too old to save changes. Reload the page.', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.state.acceptWebSocket(server);
    // view/projectId start null (see handlePresenceMessage below) and
    // live in this SAME attachment as identity specifically so they
    // survive hibernation too — a plain instance field would not.
    const attachment: RoomAttachment = {
      username: identity.username as string,
      displayName: identity.displayName as string,
      role: identity.role as string,
      assignedProjectId: (identity.assignedProjectId as string) || null,
      view: null,
      projectId: null,
      proto: url.searchParams.get('proto') === '2' ? 2 : 1,
      sync: Number(url.searchParams.get('sync')) || 0,
      ip: request.headers.get('CF-Connecting-IP') || '',
      wiped: Number(url.searchParams.get('wiped')) || 0
    };
    await this.welcome(server, attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  // Worker setting REFUSE_OLD_APPS ("on" / "off", wrangler.jsonc): whether an
  // app from before sync version 3 may still save. Its saves don't say what
  // they were made from, so they can undo newer ones. When on, such an app
  // can't connect, unless its account can only look: it then shows "Offline: 3
  // changes waiting" and asks to reload, which brings the current app. (Any
  // answer to the save itself would make it show "Live", as if saved.)
  private refusesOldApps(): boolean { return String((this.env as unknown as Record<string, unknown>).REFUSE_OLD_APPS || '').toLowerCase() === 'on'; }
  isRefusedApp(role: string, sync: number): boolean { return this.refusesOldApps() && sync < 3 && tierAtLeast(role, 'commenter'); }

  // A newly accepted connection: remember who it is, send it everything.
  async welcome(server: WebSocket, attachment: RoomAttachment): Promise<void> {
    const roomState = await this.loadRoomState();
    server.serializeAttachment({ ...attachment, restore: roomState.restoredAt || 0 });
    server.send(snapshotPayload(roomState, attachment, this.wipedAt));
    this.broadcastPresence({ to: server });
  }

  // Presence (who's currently looking at which tab/project) is
  // deliberately kept completely separate from applyMessage()/room
  // state: ephemeral connection metadata, never touches state.storage,
  // never persisted, never staleness/revision-checked. A bug here can
  // show a wrong avatar; it cannot lose or corrupt any actual data — this
  // returns before ever reaching applyMessage, and never calls persist().
  // sessionId is a random id the CLIENT generates once per page load and
  // includes on every setPresence call — the only reliable way to
  // recognize its own entry afterward. username doesn't work: anyone
  // connected via the shared team password gets username: null
  // server-side regardless of what they typed into the login prompt, so
  // comparing against the locally-typed username never matches — the
  // "seeing my own presence bubble as a phantom second user" bug
  // reported live.
  //
  // lastSeen + PRESENCE_STALE_MS below is a second, independent layer on
  // top of that: webSocketClose() is the fast path for a clean disconnect,
  // but a tab that's closed without one (crash, network drop) leaves a
  // hibernated connection in state.getWebSockets() that Cloudflare's
  // ping/pong heartbeat can take a while to notice is dead — in the
  // meantime it shows up as a ghost bubble nobody can dismiss (reported
  // live twice: once as a stray "TM" bubble, once as a duplicate "Josh"
  // bubble on someone else's screen). Since the client re-sends setPresence
  // periodically (see the client's src/sync/presence.ts setInterval), a live connection's
  // lastSeen never goes stale; one that stops updating gets quietly
  // dropped from the broadcast list on the next presence event, without
  // needing to actually close the underlying socket.
  handlePresenceMessage(ws: WebSocket, msg: { view?: unknown; projectId?: unknown; sessionId?: unknown }): void {
    const attachment = (ws.deserializeAttachment() || {}) as RoomAttachment;
    ws.serializeAttachment(Object.assign({}, attachment, {
      view: typeof msg.view === 'string' ? msg.view : null,
      projectId: typeof msg.projectId === 'string' ? msg.projectId : null,
      sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : null,
      lastSeen: Date.now()
    }));
    this.broadcastPresence();
  }

  // Sent only when the list differs from the last one sent (a heartbeat
  // alone changes nothing), and always to `to`, a connection that has just
  // opened. `gone` is a connection that is closing.
  //
  // A tab in the background sends a bare "ping" instead of its heartbeat: the
  // runtime answers it without waking this object and notes the time, which
  // counts here as having been heard from.
  private lastPresence = '';
  broadcastPresence(opts: { to?: WebSocket; gone?: WebSocket } = {}): void {
    const now = Date.now();
    const users: { username: string; displayName: string; view: string | null; projectId: string | null; sessionId: string | null }[] = [];
    for (const ws of this.state.getWebSockets()) {
      const a = ws.deserializeAttachment() as RoomAttachment | null;
      if (!a || ws === opts.gone) continue;
      const pinged = this.state.getWebSocketAutoResponseTimestamp ? this.state.getWebSocketAutoResponseTimestamp(ws) : null;
      if (a.lastSeen && (now - Math.max(a.lastSeen, pinged ? pinged.getTime() : 0)) > PRESENCE_STALE_MS) continue;
      users.push({ username: a.username, displayName: a.displayName, view: a.view || null, projectId: a.projectId || null, sessionId: a.sessionId || null });
    }
    const payload = JSON.stringify({ type: 'presence', users: users });
    const changed = payload !== this.lastPresence;
    this.lastPresence = payload;
    for (const ws of this.state.getWebSockets()) {
      if (!changed && ws !== opts.to) continue;
      try { ws.send(payload); } catch (e) { /* dead socket — webSocketClose() cleans up */ }
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // The mailbox listener (claude-mail.ts) only listens.
    if (((ws.deserializeAttachment() || {}) as RoomAttachment).mail) return;
    if (await this.isClosed()) { ws.close(4002, 'Company data deleted'); return; }
    let msg: RoomMessage;
    try {
      const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
      msg = JSON.parse(text);
    } catch (e) {
      ws.send(JSON.stringify({ type: 'error', message: 'invalid JSON' }));
      return;
    }

    if (msg && msg.type === 'setPresence') {
      this.handlePresenceMessage(ws, msg);
      return;
    }

    // Content-write authorization: the token was already verified at
    // connect time (handleWebSocketUpgrade()) and its role/assignedProjectId
    // captured in the WebSocket's own attachment, so no per-message KV
    // round-trip is needed — resolveCaller() (users.ts) already accepts
    // up-to-token-TTL staleness for the same reason. A message with no
    // matching attachment (shouldn't happen post-upgrade, but don't trust it
    // blindly) is treated as unauthorized.
    const attachment = ws.deserializeAttachment() as RoomAttachment | null;
    if (this.wipedAt && (!attachment || attachment.wiped !== this.wipedAt)) {
      ws.send(JSON.stringify({ type: 'error', msgId: msg && msg.msgId, message: 'All company data was deleted since this page was opened. Reload the page.' }));
      return;
    }
    if (this.refusesOldApps() && msg && needsCurrentApp(msg)) {
      // No answer, so it stays "waiting" there; coming back is refused above.
      ws.close(4003, 'Reload TeamSync');
      return;
    }
    // An older app goes by its clock, so what it sent before a backup was
    // restored could look newer than the backup. It connects again, gets the
    // restored schedule and works on from there.
    if (msg && needsCurrentApp(msg) && attachment && (attachment.restore || 0) !== ((this.roomState || await this.loadRoomState()).restoredAt || 0)) {
      ws.close(4003, 'Reload TeamSync');
      return;
    }
    const result = await this.applyAsUser(msg, attachment, (ack) => ws.send(JSON.stringify(ack)));
    if (result.error) {
      ws.send(JSON.stringify({ type: 'error', msgId: msg && msg.msgId, message: result.error, retry: result.retry }));
    } else if (result.rejected) {
      // The rejecting client applied its edit optimistically (this app has
      // always worked that way) before finding out the server already had
      // something newer — send fresh data immediately rather than leaving
      // their local view wrong until the next unrelated broadcast.
      ws.send(JSON.stringify(Object.assign({ type: 'rejected', msgId: msg.msgId }, result.rejected)));
      ws.send(snapshotPayload(this.roomState as RoomState, attachment, this.wipedAt));
    }
  }

  // The one commit path for a content write, whoever sends it: the app's
  // WebSocket (webSocketMessage() above) and the Claude connector
  // (/internal/mcp-apply below). In order: the tier floor for the message
  // type, the admin-only new-project rule, the assigned-project check, the
  // per-item tier filter for batches, the reducer, persist BEFORE acking
  // (rolled back on failure), the audit rows, the ack, then the broadcast
  // to every connection. `onAck` runs exactly where the WebSocket path has
  // always sent its ack: after the save, before the broadcast.
  async applyAsUser(msg: RoomMessage, attachment: RoomAttachment | null, onAck?: (ack: NonNullable<ApplyAsUserResult['ack']>) => void): Promise<ApplyAsUserResult> {
    return this.commitAsUser([msg], attachment, { onAck });
  }

  // The body of applyAsUser(), for one message or several saved together.
  // Each message is checked and run through the reducer on a working copy;
  // if any is refused, nothing is saved. Otherwise the whole result is
  // persisted once, audited once and broadcast once — so a connector write
  // of "job + card + activity line" can't land half-way, and open apps get
  // it in one delta. For a single message this is exactly the WebSocket
  // path's long-standing behavior.
  //   opts.expect       honor each message's `expect` precondition (the
  //                     connector only; see applyMcpMessages())
  //   opts.requireAll   refuse the whole commit if any message would change
  //                     nothing (the connector reports that as not saved)
  async commitAsUser(msgs: McpMessage[], attachment: RoomAttachment | null, opts: { onAck?: (ack: NonNullable<ApplyAsUserResult['ack']>) => void; expect?: boolean; requireAll?: boolean } = {}): Promise<ApplyAsUserResult> {
    const roomState = await this.loadRoomState();
    let working = roomState;
    let anyChanged = false;
    let lastAck: ApplyAsUserResult['ack'];
    // onAck runs once the write is stored. A socket that died meanwhile must
    // not keep everyone else from hearing about it.
    const acknowledge = () => {
      if (!lastAck || !opts.onAck) return;
      try { opts.onAck(lastAck); } catch (e) { /* the sender is gone; it will ask again */ }
    };
    for (const original of msgs) {
      let msg = original as RoomMessage;
      if (opts.expect && original && original.expect) {
        const { expect, ...rest } = original;
        msg = rest as RoomMessage;
        if (expectationFails(working.projects[expect.projectId], expect)) return { ok: false, changed: false, rejected: { reason: 'stale' } };
      }
      const requiredTier = msg && MESSAGE_TIER_REQUIREMENTS[msg.type];
      if (requiredTier && (!attachment || !tierAtLeast(attachment.role, requiredTier))) {
        return { ok: false, changed: false, error: 'Forbidden: requires ' + requiredTier + ' or higher' };
      }
      // 'admin' always bypasses project scoping, same as every other project-
      // restriction check in this app (see the client's switchProject()/
      // enforceProjectScopeForRole() in src/app/project.ts) — an admin account
      // can have a stored assignedProjectId left over from before being
      // promoted (the client already ignores it for role==='admin'), and this
      // check was missing that same exemption, incorrectly blocking an
      // unrestricted admin's own cross-project writes (e.g. linking a job to
      // the other project — see the client's linkJobs(), also in
      // src/app/project.ts, which deliberately writes to BOTH fixed projects
      // for exactly this feature).
      // Only an admin can start a new project (any message naming a project
      // the room doesn't have yet would otherwise create it).
      if (msg && typeof msg.projectId === 'string' && msg.type !== 'removeProject' && attachment && attachment.role !== 'admin' && working.projects && Object.keys(working.projects).length && !working.projects[msg.projectId]) {
        return { ok: false, changed: false, error: 'Forbidden: only an admin can add a project' };
      }
      if (msg && msg.projectId && attachment && attachment.role !== 'admin' && attachment.assignedProjectId && msg.projectId !== attachment.assignedProjectId) {
        return { ok: false, changed: false, error: 'Forbidden: outside your assigned project' };
      }
      // Batches with `base` (sync version 3) are role-checked item by item in
      // the reducer, which can say what it refused.
      let refused: ItemResult[] = [];
      if (msg && msg.type === 'upsertProjectBatch' && attachment && !msg.base) {
        const sent = msg as unknown as UpsertProjectBatchMessage;
        const kept = filterUpsertProjectBatchByTier(sent, working.projects[msg.projectId as string], attachment.role);
        refused = refusedByRole(sent, kept);
        msg = Object.assign({ type: msg.type }, kept) as RoomMessage;
      }

      const result = applyMessage(working, msg, attachment);

      if (result.error) {
        return { ok: false, changed: false, error: result.error };
      }
      if (result.rejected) {
        return { ok: false, changed: false, rejected: result.rejected };
      }
      if (!result.changed && opts.requireAll) {
        return { ok: false, changed: false, error: 'Not saved: ' + msg.type + ' changed nothing' };
      }
      if (result.changed) { working = result.state; anyChanged = true; }
      lastAck = result.ack;
      if (lastAck && refused.length) lastAck.items = (lastAck.items || []).concat(refused);
    }

    // The connector changed a job's dates: its cards follow in the same save.
    if (opts.expect && anyChanged && !msgs.some((m) => m.type === 'upsertCard')) {
      for (const m of msgs) {
        const jobId = m.type === 'upsertJob' && m.projectId ? (m.job as { id: string }).id : null;
        const move = jobId && stageMoves(m.projectId as string, working.projects[m.projectId as string], Date.now(), jobId);
        if (move) working = applyMessage(working, move, attachment && { ...attachment, role: 'admin' }).state;
      }
    }

    if (anyChanged) {
      // Persist BEFORE acking: the client's pendingWrites/
      // armStuckWriteWatch() (src/sync/outbound.ts) treats an ack as "the
      // server has safely stored this" and clears its own retry tracking
      // the moment one arrives. Acking first and persisting after made
      // that promise false — a persist() failure between the two left the
      // client believing a write succeeded that was never actually
      // durable. this.roomState is rolled back on failure so this DO's
      // own in-memory state doesn't drift from what's actually on disk,
      // and the client gets an error (not silence) so its own retry path
      // — the actual safety net — has something to act on.
      const previousState = this.roomState;
      const delta = computeRoomDelta(previousState as RoomState, working);
      this.roomState = working;
      try {
        await this.persist(previousState, delta);
      } catch (e) {
        this.roomState = previousState;
        console.error('Failed to persist room state:', e);
        return { ok: false, changed: false, error: 'Failed to save — please retry', retry: true };
      }
      // Audit rows for what this write actually changed. Not awaited: the
      // runtime holds outgoing messages until storage writes started here
      // have completed, and an audit failure must not fail the edit.
      if (delta && attachment) {
        this.appendAudit(describeChange(previousState as RoomState, this.roomState as RoomState, delta, { user: attachment.username, role: attachment.role, ip: attachment.ip, via: attachment.via }, Date.now()))
          .catch((e) => console.error('Audit write failed:', e));
      }
      acknowledge();
      if (delta) this.broadcastChange(previousState as RoomState, this.roomState as RoomState, delta);
      return { ok: true, changed: true, ack: lastAck };
    }
    acknowledge();
    return { ok: true, changed: false, ack: lastAck };
  }

  // ---- Claude connector (worker/src/mcp/) ----
  // Saved connector writes allowed per person per hour, counted in this
  // object's own storage. A refused or unchanged write doesn't count.
  static MCP_WRITES_PER_HOUR = 120;

  async mcpWriteCount(username: string, now: number): Promise<{ start: number; count: number }> {
    const rec = await this.state.storage.get<{ start: number; count: number }>(MCP_RATE_PREFIX + username);
    return !rec || now - rec.start >= 60 * 60 * 1000 ? { start: now, count: 0 } : rec;
  }

  // Applies one connector write: its messages saved together through
  // commitAsUser() (all or nothing). A message may carry `expect` — the
  // versions of the job and card as the connector last read them (or
  // `absent: true` for a job it is creating) — and the whole write is
  // refused as stale if either has moved on since, so a read-modify-write can never quietly undo
  // someone else's edit made in between. The check and the save are safe
  // from interleaving: between them this object only awaits its own storage,
  // and a Durable Object delivers no other request or WebSocket message
  // while a storage operation is in flight (its input gate).
  // Cards whose dates have reached another stage; how many were moved.
  async catchUpStages(): Promise<number> {
    let moved = 0;
    for (const pid of Object.keys((await this.loadRoomState()).projects)) {
      const move = stageMoves(pid, (this.roomState as RoomState).projects[pid], Date.now());
      if (!move) continue;
      const res = await this.commitAsUser([move], { username: 'teamsync', displayName: 'TeamSync', role: 'admin', assignedProjectId: null, view: null, projectId: null, via: 'dates' });
      if (res.changed) moved += (move.boardCards as unknown[]).length;
    }
    return moved;
  }

  async applyMcpMessages(attachment: RoomAttachment, messages: McpMessage[]): Promise<{ result?: ApplyAsUserResult; limited?: boolean }> {
    const now = Date.now();
    const rate = await this.mcpWriteCount(attachment.username, now);
    if (rate.count >= ApsRoom.MCP_WRITES_PER_HOUR) return { limited: true };
    const result = await this.commitAsUser(messages, attachment, { expect: true, requireAll: true });
    if (result.changed) await this.state.storage.put(MCP_RATE_PREFIX + attachment.username, { start: rate.start, count: rate.count + 1 });
    return { result };
  }

  // What each connection gets is what its person may see; connections that see
  // the same (scopeKey()) share one payload.
  broadcastSnapshot(): void {
    const cache = new Map<string, string>();
    for (const ws of this.state.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as RoomAttachment | null;
      const key = scopeKey(attachment);
      let payload = cache.get(key);
      if (payload === undefined) {
        payload = snapshotPayload(this.roomState as RoomState, attachment, this.wipedAt);
        cache.set(key, payload);
      }
      try { ws.send(payload); } catch (e) { /* dead socket, webSocketClose() cleans up */ }
    }
  }

  // After an accepted write: clients that speak protocol 2 get only what
  // changed ({type:'delta'}, typically a few KB); older clients still get
  // the full snapshot they expect. The sender gets the delta too — it's
  // how its own edit is confirmed back into its view, same as the old
  // snapshot echo. A connection that can see none of the change (a
  // project-restricted user, edit in another project) gets nothing.
  broadcastChange(prev: RoomState, next: RoomState, delta: RoomDelta): void {
    const snapshotCache = new Map<string, string>();
    const deltaCache = new Map<string, string | null>();
    for (const ws of this.state.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as RoomAttachment | null;
      const key = scopeKey(attachment);
      let payload: string | null | undefined;
      if (attachment && attachment.proto === 2) {
        payload = deltaCache.get(key);
        if (payload === undefined) {
          payload = deltaPayload(delta, attachment, prev, next);
          deltaCache.set(key, payload);
        }
      } else {
        payload = snapshotCache.get(key);
        if (payload === undefined) {
          payload = snapshotPayload(next, attachment, this.wipedAt);
          snapshotCache.set(key, payload);
        }
      }
      if (!payload) continue;
      try { ws.send(payload); } catch (e) { /* dead socket, webSocketClose() cleans up */ }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): Promise<void> {
    try { ws.close(code, reason); } catch (e) {}
    // So everyone else's presence list drops this person promptly
    // instead of waiting for the next unrelated broadcast.
    this.broadcastPresence({ gone: ws });
  }

  async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error('APS room websocket error:', error);
  }
}

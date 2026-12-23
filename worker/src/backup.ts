// --- BACKUP/RESTORE — talks to the room's own Durable Object, whose
// /internal/export and /internal/import endpoints speak plain JSON in
// the room's own shape.
// External backup FILE shape (v3: jobs/boardCards/calendarEvents as
// arrays, deletedIds, boardColumns, fieldOptions, header) is kept stable
// for continuity with existing backups and the client's downloadBackupFile().
import { waitingAccounts } from './accounts.ts';
import { signedIn } from './route-auth.ts';
import type { Call } from './route-auth.ts';
import { recordAudit, clientIp } from './audit.ts';
import { jsonResponse } from './http.ts';
import { getRoomStub } from './room-stub.ts';
import { listAll } from './r2.ts';
import { expiredBackups } from './backup-retention.ts';
import {
  SHOP_BACKUPS, AUDIT_BACKUPS, ACCOUNT_BACKUPS, LATEST_ACCOUNTS, putJson, getJson,
  backupShop, restoreShop, backupAudit, restoreAudit,
  backupAccounts, readAccounts, missingAccounts, restoreAccounts, accountsBucket, NotSetUp
} from './backup-parts.ts';
import type { RoomState, Project, Job, BoardCard, CalendarEvent } from './types.ts';

// The external backup FILE shape — an array-based projection of the
// room's own map-based Project shape, kept stable for continuity with
// existing backups and the client's downloadBackupFile().
export interface AppFormatProject {
  id?: string;
  name: string;
  jobs: Job[];
  boardColumns: unknown[];
  boardCards: BoardCard[];
  calendarEvents: CalendarEvent[];
  fieldOptions: Record<string, unknown>;
  deletedIds: Record<string, number>;
  header: Record<string, unknown>;
  // Added later — absent from older backup files, which still restore
  // (these then fall back to empty/zero, the old behavior).
  workflowItems?: unknown[];
  activityLog?: Project['activityLog'];
  fieldRevisions?: Project['fieldRevisions'];
  rev?: number;
  // Items stored under a name other than their own id (see roomStateToAppFormat()).
  strayItems?: { jobs?: Record<string, unknown>; boardCards?: Record<string, unknown>; calendarEvents?: Record<string, unknown> };
  [key: string]: unknown;
}

export interface AppFormat {
  version: number;
  projects: Record<string, AppFormatProject>;
  activeProjectId: string | null;
}

// The project fields that change shape between the room and the file.
const FILE_ARRAYS = ['jobs', 'boardCards', 'calendarEvents'] as const;

export function roomStateToAppFormat(roomState: RoomState): AppFormat {
  const projects: Record<string, AppFormatProject> = {};
  for (const [projId, proj] of Object.entries(roomState.projects || {})) {
    const file: AppFormatProject = {
      // Every field the project has, known here or not, so one added later
      // is never dropped by a backup (as Workflow Items once were).
      ...proj,
      id: projId,
      name: proj.name || 'Untitled Project',
      jobs: Object.values(proj.jobs || {}).sort((a, b) => ((a && a.order as number) || 0) - ((b && b.order as number) || 0)),
      boardColumns: proj.boardColumns || [],
      boardCards: Object.values(proj.boardCards || {}),
      calendarEvents: Object.values(proj.calendarEvents || {}),
      fieldOptions: proj.fieldOptions || {},
      deletedIds: proj.deletedIds || {},
      header: proj.header || { title: proj.name || 'Untitled', subtitle: '', theme: { c1: '#1a237e', c2: '#3949ab' } },
      workflowItems: (proj.workflowItems as unknown[]) || [],
      activityLog: proj.activityLog || [],
      fieldRevisions: proj.fieldRevisions,
      rev: proj.rev || 0
    };
    // The arrays carry items by their own id. One stored under another name
    // (or without an id) would be lost on the way back, so it goes separately.
    const stray: NonNullable<AppFormatProject['strayItems']> = {};
    FILE_ARRAYS.forEach(function (kind) {
      Object.entries(proj[kind] || {}).forEach(function ([key, item]) {
        if (item && item.id !== undefined && String(item.id) === key) return;
        (stray[kind] = stray[kind] || {})[key] = item;
      });
      const odd = stray[kind];
      if (odd) file[kind] = (file[kind] as unknown[]).filter((it) => !Object.values(odd).includes(it)) as never;
    });
    if (Object.keys(stray).length) file.strayItems = stray;
    projects[projId] = file;
  }
  return { version: 3, projects, activeProjectId: Object.keys(projects)[0] || null };
}

export function appFormatToRoomState(appData: { projects?: Record<string, Partial<AppFormatProject>> }): RoomState {
  const projects: Record<string, Project> = {};
  for (const [projId, proj] of Object.entries(appData.projects || {})) {
    const { id: fileId, strayItems, ...rest } = proj;
    const strays = strayItems || {};
    const byId = function <T extends { id?: unknown }>(items: T[] | undefined, stray: Record<string, unknown> | undefined): Record<string, T> {
      const out: Record<string, T> = {};
      (items || []).forEach(function (it) {
        if (!it || it.id === undefined || it.id === null || it.id === '') return;
        out[String(it.id)] = it;
      });
      return Object.assign(out, stray || {}) as Record<string, T>;
    };
    projects[projId] = {
      ...rest,
      name: proj.name || 'Untitled Project',
      jobs: byId<Job>(proj.jobs, strays.jobs),
      boardCards: byId<BoardCard>(proj.boardCards, strays.boardCards),
      calendarEvents: byId<CalendarEvent>(proj.calendarEvents, strays.calendarEvents),
      boardColumns: proj.boardColumns || [],
      fieldOptions: proj.fieldOptions || {},
      deletedIds: proj.deletedIds || {},
      header: proj.header || { title: proj.name || 'Untitled', subtitle: '', theme: { c1: '#1a237e', c2: '#3949ab' } },
      workflowItems: Array.isArray(proj.workflowItems) ? proj.workflowItems : [],
      activityLog: Array.isArray(proj.activityLog) ? proj.activityLog : [],
      rev: typeof proj.rev === 'number' ? proj.rev : 0,
      fieldRevisions: Object.assign({ boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 }, proj.fieldRevisions || {})
    };
  }
  return { projects };
}

// ---- Running them ----
export const PROJECT_BACKUPS = 'backups/';
export type BackupPart = 'projects' | 'shop' | 'audit' | 'accounts';
export const PART_FOLDER: Record<BackupPart, string> = { projects: PROJECT_BACKUPS, shop: SHOP_BACKUPS, audit: AUDIT_BACKUPS, accounts: ACCOUNT_BACKUPS };
const PARTS = Object.keys(PART_FOLDER) as BackupPart[];
// 'backup-status' in KV: when each part last worked, and what went wrong since.
export const BACKUP_STATUS_KEY = 'backup-status';
export type BackupStatus = Partial<Record<BackupPart, { okAt?: number; failedAt?: number; error?: string; toldAt?: number }>>;
// The job runs every 6 hours; two runs missed in a row is overdue.
export const BACKUP_OVERDUE_MS = 13 * 60 * 60 * 1000;

async function saveProjects(env: Env, name: string): Promise<string> {
  const res = await getRoomStub(env).fetch('https://internal/internal/export');
  if (!res.ok) throw new Error(`Room export failed: ${res.status}`);
  const roomState = await res.json() as RoomState;
  if (!roomState || !roomState.projects) throw new Error('Room export came back without projects');
  return putJson(env, PROJECT_BACKUPS + name, roomStateToAppFormat(roomState));
}

export async function readBackupStatus(env: Env): Promise<BackupStatus> {
  try { return JSON.parse((await env.USERS_KV.get(BACKUP_STATUS_KEY)) || '{}') || {}; } catch (e) { return {}; }
}

// ---- Clearing old copies (backup-retention.ts) ----
// 'backup-retention' in KV: when these rules first ran, and for each part the
// files the audit log says will go next. Only those go, on the run after, and
// only if the rules still say so.
export const RETENTION_KEY = 'backup-retention';
interface Retention { since: number; next?: Partial<Record<BackupPart, string[]>> }

const bucketOf = (env: Env, part: BackupPart) => (part === 'accounts' ? accountsBucket(env) : env.BACKUP_BUCKET);

async function clearOld(env: Env, part: BackupPart, now: number): Promise<void> {
  const bucket = bucketOf(env, part), raw = await env.USERS_KV.get(RETENTION_KEY);
  if (!bucket) return;
  const saved: Retention = raw ? JSON.parse(raw) : { since: now };
  if (!raw) await env.USERS_KV.put(RETENTION_KEY, JSON.stringify(saved));
  const drop = expiredBackups((await listAll(bucket, PART_FOLDER[part])).map((o) => o.key), now, saved.since);
  const told = new Set((saved.next && saved.next[part]) || []);
  const go = drop.filter((k) => told.has(k)), later = drop.filter((k) => !told.has(k));
  for (let i = 0; i < go.length; i += 1000) await bucket.delete(go.slice(i, i + 1000));
  if (!later.length && !told.size) return;
  const entries = [];
  for (let i = 0; i < later.length; i += 50) entries.push({ at: now, user: 'TeamSync', action: 'Old backups to be cleared on the next run', item: PART_FOLDER[part], details: later.slice(i, i + 50).map((k) => k.slice(PART_FOLDER[part].length)).join(', ') });
  if (entries.length) {
    const res = await getRoomStub(env).fetch('https://internal/internal/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) });
    if (!res.ok) throw new Error('Could not write the list to the audit log: ' + res.status);
  }
  saved.next = Object.assign({}, saved.next, { [part]: later });
  await env.USERS_KV.put(RETENTION_KEY, JSON.stringify(saved));
}

// Every part, each on its own: one that fails is recorded and told to the
// admins, and the rest still run. Returns the project copy's key. A part that
// was never set up isn't in `failed`; the admins are told once a week.
export async function runBackup(env: Env, manual = false): Promise<{ key: string | null; failed: Partial<Record<BackupPart, string>> }> {
  const stamp = new Date().toISOString() + '.json', prefix = manual ? 'manual-' : '';
  const run: Record<BackupPart, () => Promise<string>> = {
    projects: () => saveProjects(env, (prefix || 'teamsync-') + stamp),
    shop: () => backupShop(env, (prefix || 'shop-') + stamp),
    audit: () => backupAudit(env),
    accounts: () => backupAccounts(env, (prefix || 'accounts-') + stamp),
  };
  const failed: Partial<Record<BackupPart, string>> = {};
  const status = await readBackupStatus(env);
  let key: string | null = null;
  for (const part of PARTS) {
    try {
      const saved = await run[part]();
      if (part === 'projects') key = saved;
      status[part] = { okAt: Date.now() };
      console.log('Backup complete:', saved);
    } catch (err) {
      console.error('Backup failed (' + part + '):', err);
      const error = err instanceof Error ? err.message : String(err), told = (status[part] && status[part]!.toldAt) || 0;
      status[part] = Object.assign({}, status[part], { failedAt: Date.now(), error });
      if (!(err instanceof NotSetUp)) failed[part] = error;
      else if (Date.now() - told > 7 * 24 * 60 * 60 * 1000) {
        status[part]!.toldAt = Date.now();
        await recordAudit(env, { user: 'TeamSync', action: 'Backup failed', item: part, details: error });
      }
      continue;
    }
    // An old copy only goes once a new one is safely in.
    try {
      await clearOld(env, part, Date.now());
    } catch (pruneErr) {
      console.error('Backup succeeded but clearing old copies failed:', pruneErr);
    }
  }
  try { await env.USERS_KV.put(BACKUP_STATUS_KEY, JSON.stringify(status)); } catch (e) { console.error('Backup status not saved:', e); }
  const bad = Object.keys(failed) as BackupPart[];
  if (bad.length) {
    await recordAudit(env, { user: 'TeamSync', action: 'Backup failed', item: bad.join(', '), details: bad.map((p) => p + ': ' + failed[p]).join('; ').slice(0, 500) });
  }
  return { key, failed };
}

export async function runRestore(env: Env, backupKey: string): Promise<{ restoredFrom: string }> {
  const appData = await getJson(env, backupKey) as AppFormat;
  if (!appData || (appData.version !== 2 && appData.version !== 3) || !appData.projects) {
    throw new Error("Backup file doesn't look like a valid v2/v3 export (missing 'projects').");
  }

  // A copy of what is there now, before anything is touched. If it can't be
  // saved, nothing is restored: there would be no way back.
  try {
    const safetyKey = await saveProjects(env, 'pre-restore-safety-' + new Date().toISOString() + '.json');
    console.log("Pre-restore safety snapshot saved:", safetyKey);
  } catch (err) {
    throw new Error("Nothing was restored: a safety copy of the current data couldn't be saved first (" + (err instanceof Error ? err.message : String(err)) + ')');
  }

  const importRes = await getRoomStub(env).fetch('https://internal/internal/import', {
    method: 'POST',
    body: JSON.stringify(appFormatToRoomState(appData))
  });
  if (!importRes.ok) {
    const body = await importRes.text().catch(() => "");
    throw new Error(`Room import failed: ${importRes.status} ${body}`);
  }

  console.log("Restore complete from:", backupKey);
  return { restoredFrom: backupKey };
}

function partOf(key: string): BackupPart | null {
  return PARTS.find((p) => key.startsWith(PART_FOLDER[p]) && key.length > PART_FOLDER[p].length) || null;
}

export const handleTriggerBackup = signedIn('admin', async ({ request, env, cors: corsHeaders, user }: Call<{ token?: string }>) => {
  const { key, failed } = await runBackup(env, true);
  if (key) await recordAudit(env, { user: user.username, role: 'admin', action: 'Ran a manual backup', item: key, ip: clientIp(request) });
  const bad = Object.keys(failed) as BackupPart[];
  if (bad.length) return jsonResponse({ success: false, error: bad.map((p) => p + ': ' + failed[p]).join('; ') }, 500, corsHeaders);
  return jsonResponse({ success: true, key }, 200, corsHeaders);
});

// POST { token, part? } -> { backups, part, status }. `backups` lists one
// part (the projects unless asked otherwise), newest first; `status` says, for
// every part, when the last good copy was made and whether it is overdue.
export const handleListBackups = signedIn('admin', async ({ env, cors: corsHeaders, body }: Call<{ token?: string; part?: string }>) => {
  const part = PARTS.find((p) => p === body.part) || 'projects';
  const bucket = bucketOf(env, part), objects = bucket ? await listAll(bucket, PART_FOLDER[part]) : [];
  const backups = objects
    .filter((o) => o.key !== LATEST_ACCOUNTS)
    .sort((a, b) => new Date(b.uploaded).getTime() - new Date(a.uploaded).getTime())
    .map(o => ({
      key: o.key,
      size: o.size,
      uploaded: o.uploaded,
      // An audit file is one day, whenever it was last written.
      date: part === 'audit' ? o.key.slice(AUDIT_BACKUPS.length, -5) : new Date(o.uploaded).toLocaleString("en-US", { timeZone: "America/Chicago" })
    }));
  const saved = await readBackupStatus(env);
  const status: Record<string, { lastGoodAt: number | null; overdue: boolean; error?: string }> = {};
  PARTS.forEach((p) => {
    let at = (saved[p] && saved[p]!.okAt) || null;
    // Before this version kept a record: the newest copy itself.
    if (!at && p === part && p === 'projects' && backups.length) at = new Date(backups[0].uploaded).getTime();
    status[p] = { lastGoodAt: at, overdue: at ? Date.now() - at > BACKUP_OVERDUE_MS : p === 'projects', error: saved[p] && saved[p]!.error };
  });
  // Account changes KV hasn't taken yet: to look at before a rollback (docs/rollback.md).
  const accountsWaiting = await waitingAccounts(env).catch(() => null);
  return jsonResponse({ backups, part, status, accountsWaiting }, 200, corsHeaders);
});

// POST-only, credentials in the JSON body — was GET with
// username/password/key as query params, which lands verbatim in
// Worker access logs on every download. The client now fetch()es this
// (instead of window.open(), which can't send a POST body) and turns
// the response into a local download itself.
export const handleDownloadBackup = signedIn('admin', async ({ request, env, cors: corsHeaders, body, user }: Call<{ token?: string; key?: string }>) => {
  const key = body.key;
  if (!key) return jsonResponse({ error: "Missing key" }, 400, corsHeaders);
  // The bucket also holds attachments and the saws' files, and the accounts
  // backups have password hashes: only the plain backups can be downloaded.
  const part = partOf(String(key));
  if (!part) return jsonResponse({ error: "Not found" }, 404, corsHeaders);
  if (part === 'accounts') return jsonResponse({ error: "Accounts backups can't be downloaded" }, 403, corsHeaders);

  const obj = await env.BACKUP_BUCKET.get(key);
  if (!obj) return jsonResponse({ error: "Not found" }, 404, corsHeaders);
  await recordAudit(env, { user: user.username, role: 'admin', action: 'Downloaded a backup', item: key, ip: clientIp(request) });

  return new Response(obj.body, {
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="aps-backup-${key.split("/").pop()}"`
    }
  });
});

// Same reasoning as handleDownloadBackup above — POST + JSON body instead
// of the admin password sitting in a GET query string. The key's folder says
// what is restored (backup-parts.ts). For accounts, `accounts` names the ones
// to bring back; without it the answer lists the ones that are missing.
export const handleRestoreBackup = signedIn('admin', async ({ request, env, cors: corsHeaders, body, user }: Call<{ token?: string; key?: string; confirm?: string; accounts?: unknown }>) => {
  const me = user.username;
  const key = body.key;
  const confirm = body.confirm;
  if (!key) return jsonResponse({ error: "Missing key" }, 400, corsHeaders);
  const part = partOf(String(key));
  if (!part) return jsonResponse({ error: "Not a backup: " + key }, 400, corsHeaders);
  try {
    if (part === 'accounts' && !Array.isArray(body.accounts)) {
      return jsonResponse({ missing: await missingAccounts(env, await readAccounts(env, key)) }, 200, corsHeaders);
    }
    if (confirm !== "RESTORE") {
      return jsonResponse({ error: "Missing confirm:'RESTORE' — this action overwrites the live room. Include confirm:'RESTORE' in the body to proceed." }, 400, corsHeaders);
    }
    let result: Record<string, unknown>, details: string | undefined;
    if (part === 'projects') result = await runRestore(env, key);
    else if (part === 'shop') result = await restoreShop(env, key);
    else if (part === 'audit') result = await restoreAudit(env, key);
    else {
      const names = (body.accounts as unknown[]).filter((n): n is string => typeof n === 'string');
      const back = await restoreAccounts(env, await readAccounts(env, key), names, me);
      result = { ...back };
      details = 'accounts: ' + (back.accounts.join(', ') || 'none') + '; settings: ' + (back.settings.join(', ') || 'none') +
        (back.withoutEmail.length ? '; without their email, which another account has now: ' + back.withoutEmail.join(', ') : '');
    }
    await recordAudit(env, { user: me, role: 'admin', action: 'Restored from backup', item: key, ip: clientIp(request), details });
    return jsonResponse({ success: true, ...result }, 200, corsHeaders);
  } catch (err) {
    console.error("Restore failed:", err);
    return jsonResponse({ success: false, error: String(err) }, 500, corsHeaders);
  }
});

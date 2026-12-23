// --- COMPLIANCE ENDPOINTS ---
// Audit log export, the "export all our data" download, and the scheduled
// "delete all our data". Admin actions re-check the caller's admin role
// against the account itself (requireAdmin) and record themselves in the
// audit trail.
import { signedIn } from './route-auth.ts';
import type { Call } from './route-auth.ts';
import { jsonResponse } from './http.ts';
import { getRoomStub } from './room-stub.ts';
import { listAllUsers, verifyCredentials } from './users.ts';
import { roomStateToAppFormat } from './backup.ts';
import { SHOP_BACKUPS, AUDIT_BACKUPS, ACCOUNT_BACKUPS, accountsBucket } from './backup-parts.ts';
import { TRASH } from './attachment-files.ts';
import { SAW_FILES_PREFIX } from './saw-files.ts';
import { mailStub } from './claude-mail.ts';
import { recordAudit, clientIp } from './audit.ts';
import { CLOSED_MESSAGE, DELETION_KV_KEY, DELETION_DELAY_MS, deletion } from './closing.ts';
import type { DeletionAnswer } from './closing.ts';
import type { RoomState } from './types.ts';

// POST { token, from, to, after? } -> { entries, cursor }. from/to are ms
// timestamps (inclusive). Returns up to 5,000 entries, oldest first; pass
// the returned cursor back as `after` for the next page (null when done).
export const handleAuditExport = signedIn('admin', async ({ request, env, cors: corsHeaders, body, user }: Call<{ token?: string; from?: number; to?: number; after?: string | null }>) => {
  const from = typeof body.from === "number" ? body.from : 0;
  const to = typeof body.to === "number" ? body.to : Date.now();
  if (!(to >= from)) return jsonResponse({ error: "Invalid date range" }, 400, corsHeaders);

  const qs = new URLSearchParams({ from: String(from), to: String(to) });
  if (typeof body.after === "string" && body.after) qs.set("after", body.after);
  const res = await getRoomStub(env).fetch("https://internal/internal/audit-list?" + qs.toString());
  if (!res.ok) return jsonResponse({ error: "Could not read the audit log" }, 500, corsHeaders);
  const page = await res.json() as { entries: unknown[]; cursor: string | null };
  // One entry per download, not per page.
  if (!body.after) {
    await recordAudit(env, { user: user.username, role: "admin", action: "Downloaded audit log", ip: clientIp(request),
      details: new Date(from).toISOString().slice(0, 10) + " to " + new Date(to).toISOString().slice(0, 10) });
  }
  return jsonResponse(page, 200, corsHeaders);
});

export const DATA_EXPORT_FORMAT = "teamsync-export-v1";

// POST { token } -> one JSON document with everything the company has
// stored: every project (in the backup format, so it can also be restored
// from), the user list (never password hashes or salts) and a list of the
// attached files (downloadable individually; file contents aren't inlined).
export const handleDataExport = signedIn('admin', async ({ request, env, cors: corsHeaders, user }: Call<{ token?: string }>) => {

  const res = await getRoomStub(env).fetch("https://internal/internal/export");
  if (!res.ok) return jsonResponse({ error: "Could not read project data" }, 500, corsHeaders);
  const roomState = await res.json() as RoomState;

  const users = (await listAllUsers(env)).map(function (u) {
    return { username: u.username, displayName: u.displayName, role: u.role, assignedProjectId: u.assignedProjectId, isLead: u.isLead, createdAt: u.createdAt, twoStepEnabled: u.mfaEnabled, email: u.email || null, emailConfirmed: u.emailConfirmed };
  });

  const attachments: { key: string; size: number; uploaded: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUP_BUCKET.list({ prefix: "attachments/", cursor: cursor });
    page.objects.forEach(function (o) { attachments.push({ key: o.key, size: o.size, uploaded: new Date(o.uploaded).toISOString() }); });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const exportedAt = new Date().toISOString();
  await recordAudit(env, { user: user.username, role: "admin", action: "Exported all company data", ip: clientIp(request) });
  return new Response(JSON.stringify({
    format: DATA_EXPORT_FORMAT,
    exportedAt: exportedAt,
    exportedBy: user.username,
    notes: "projects uses the TeamSync backup format. users never includes password data. " +
      "attachments lists every uploaded file; download one with the attachment link in the app. " +
      "The audit log is exported separately (Settings > Security & data).",
    projects: roomStateToAppFormat(roomState),
    users: users,
    attachments: attachments,
  }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="teamsync-export-' + exportedAt.slice(0, 10) + '.json"' }
  });
});

// ===== "Delete all our data" =====
// Two steps, seven days apart, so a mistake or a compromised admin account
// can't destroy everything at once:
//   1. An admin schedules it (password re-entered + the typed phrase). The
//      deletion date is set here, server-side, DELETION_DELAY_MS ahead.
//      Every signed-in user sees a warning banner until then, and any admin
//      can cancel. Both steps are in the audit trail.
//   2. The 6-hourly scheduled job (index.ts) runs runDueDeletion(), which
//      deletes everything once that date has passed: all project data and
//      the audit trail (the room Durable Object's storage), Claude's mailbox,
//      every backup, attachment, saw file and Bunk Organizer save (R2), and
//      every account and setting (KV). TeamSync is closed to everyone while it
//      runs (closing.ts). It leaves one audit entry recording that the
//      deletion happened. One that fails part way stays closed and carries on
//      at the next run; it can't be cancelled any more.
// Nothing else starts a deletion.
// The request itself is looked after in closing.ts.
export { DELETION_KV_KEY, DELETION_DELAY_MS };
export const DELETION_CONFIRM_PHRASE = "DELETE ALL DATA";

// POST { token } -> { scheduled: ScheduledDeletion | null }. Any signed-in
// user: everyone should be able to see that deletion is pending.
export const handleDeletionStatus = signedIn('user', async ({ env, cors: corsHeaders }: Call<{ token?: string }>) => {
  return jsonResponse({ scheduled: (await deletion(env, { op: 'get' })).scheduled }, 200, corsHeaders);
});

// POST { token, password, confirm } -> { scheduled }.
export const handleDeletionSchedule = signedIn('admin', async ({ request, env, cors: corsHeaders, body, user }: Call<{ token?: string; password?: string; confirm?: string }>) => {
  if (body.confirm !== DELETION_CONFIRM_PHRASE) {
    return jsonResponse({ error: 'Type "' + DELETION_CONFIRM_PHRASE + '" exactly to confirm' }, 400, corsHeaders);
  }
  if (!(await verifyCredentials(env, user.username, body.password))) {
    return jsonResponse({ error: "Password is incorrect" }, 403, corsHeaders);
  }
  const { scheduled, isNew } = await deletion(env, { op: 'schedule', by: user.username });
  if (!isNew || !scheduled) return jsonResponse({ scheduled }, 200, corsHeaders);
  await recordAudit(env, { user: user.username, role: "admin", action: "Scheduled deletion of all company data", ip: clientIp(request),
    details: "deletes on " + new Date(scheduled.executeAt).toISOString() });
  return jsonResponse({ scheduled: scheduled }, 200, corsHeaders);
});

// POST { token } -> { scheduled: null }. Any admin can cancel.
export const handleDeletionCancel = signedIn('admin', async ({ request, env, cors: corsHeaders, user }: Call<{ token?: string }>) => {
  const existing = (await deletion(env, { op: 'cancel' })).scheduled;
  if (existing && existing.startedAt) return jsonResponse({ error: CLOSED_MESSAGE + " It can't be cancelled any more." }, 409, corsHeaders);
  if (existing) {
    await recordAudit(env, { user: user.username, role: "admin", action: "Cancelled deletion of all company data", ip: clientIp(request),
      details: "had been requested by " + existing.requestedBy });
  }
  return jsonResponse({ scheduled: null }, 200, corsHeaders);
});

async function deleteR2Prefix(bucket: R2Bucket, prefix: string): Promise<number> {
  let n = 0;
  for (;;) {
    const page = await bucket.list({ prefix: prefix, limit: 1000 });
    if (!page.objects.length) return n;
    await bucket.delete(page.objects.map(function (o) { return o.key; }));
    n += page.objects.length;
  }
}

// Everything but the schedule itself, which goes last of all.
async function kvNames(kv: KVNamespace): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ cursor: cursor });
    page.keys.forEach(function (k) { if (k.name !== DELETION_KV_KEY) names.push(k.name); });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return names;
}
// Lists every key first, then deletes: deleting while paging through a
// listing can shift the pages and skip keys.
async function deleteAllKv(kv: KVNamespace): Promise<number> {
  const names = await kvNames(kv);
  for (const name of names) await kv.delete(name);
  return names.length;
}

// Every store there is, by name: how to empty it, and how to see that it is.
function stores(env: Env, id: string): { name: string; empty: () => Promise<number>; left: () => Promise<number> }[] {
  const out: { name: string; empty: () => Promise<number>; left: () => Promise<number> }[] = [];
  // Claude's mailbox is a second instance of the same object (claude-mail.ts).
  for (const [name, stub] of [["room", getRoomStub(env)], ["mailbox", mailStub(env)]] as const) {
    out.push({ name, empty: async () => { await wipeStep(stub, name, "", { id }); return 0; }, left: async () => (await wipeStep(stub, name, "left")).left || 0 });
  }
  const r2 = (bucket: R2Bucket, prefix: string, name: string) => out.push({ name, empty: () => deleteR2Prefix(bucket, prefix), left: async () => (await bucket.list({ prefix, limit: 1 })).objects.length });
  r2(env.BACKUP_BUCKET, "backups/", "backups");
  r2(env.BACKUP_BUCKET, "attachments/", "attachments");
  // The other backups, removed attachments, the saws' files and the Bunk Organizer's saves.
  for (const prefix of [SHOP_BACKUPS, AUDIT_BACKUPS, ACCOUNT_BACKUPS, TRASH, SAW_FILES_PREFIX, "bunk-organizer/"]) r2(env.BACKUP_BUCKET, prefix, prefix);
  const accounts = accountsBucket(env);
  if (accounts) r2(accounts, "", "accounts bucket");
  // Accounts and settings, plus the Claude connector's sign-ins (its keys
  // name the username), when that namespace is bound.
  const oauthKv = (env as unknown as { OAUTH_KV?: KVNamespace }).OAUTH_KV;
  for (const kv of [oauthKv, env.USERS_KV]) if (kv) out.push({ name: "accounts and settings", empty: () => deleteAllKv(kv), left: async () => (await kvNames(kv)).length });
  return out;
}
async function wipeStep(stub: DurableObjectStub, name: string, step: string, body?: unknown): Promise<{ left?: number }> {
  const res = await stub.fetch("https://internal/internal/wipe" + (step ? "?step=" + step : ""), { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error("Wiping the " + name + " failed: " + res.status);
  return await res.json() as { left?: number };
}

// KV shows a change everywhere within about a minute: how long to wait for
// every running copy of this Worker to know TeamSync is closed, and for a
// listing to forget deleted keys.
export const DELETION_TIMING = { waitMs: 90 * 1000 };
const settle = () => new Promise((r) => setTimeout(r, DELETION_TIMING.waitMs));

// Called by the scheduled job. Returns true if it deleted (the caller then
// skips that run's backup). Throws if anything is left: TeamSync then stays
// closed and the next run carries on.
export async function runDueDeletion(env: Env, now?: number): Promise<boolean> {
  let start: DeletionAnswer;
  try { start = await deletion(env, { op: 'start', now }); } catch (e) {
    console.error("A due deletion could not be looked for or started; the next run tries again:", e);
    return false;
  }
  const scheduled = start.scheduled;
  if (!scheduled) {
    if (start.damaged) await recordAudit(env, { user: "TeamSync", action: "Removed a damaged request to delete all company data", details: start.damaged });
    // Normally open already; not if a run was interrupted.
    try { await wipeStep(mailStub(env), "mailbox", "open"); } catch (e) { console.error("The mailbox may still be closed; the next run tries again:", e); }
    return false;
  }
  const id = String(scheduled.id);
  console.warn("Running scheduled deletion of all company data:", JSON.stringify(scheduled));
  await wipeStep(mailStub(env), "mailbox", "close", { id });
  if (start.isNew) await settle();

  const removed: Record<string, number> = {};
  let left: string[] = [];
  for (let round = 0; round < 3; round++) {
    if (round) await settle();
    for (const s of stores(env, id)) removed[s.name] = (removed[s.name] || 0) + await s.empty();
    // Every store looked at again, all in one go, after the last of them was emptied.
    left = [];
    for (const s of stores(env, id)) if (await s.left()) left.push(s.name);
    if (!left.length) break;
  }
  if (left.length) throw new Error("Deletion not finished, still something in: " + left.join(", "));

  await wipeStep(mailStub(env), "mailbox", "open", { id });
  await wipeStep(getRoomStub(env), "room", "open", { id, at: Date.now(), user: scheduled.requestedBy, action: "Deleted all company data",
    details: "requested " + new Date(scheduled.requestedAt).toISOString() + "; removed " + removed.backups + " backups, " + removed.attachments + " attachments, " + removed["accounts and settings"] + " account/setting entries" });
  // Done either way: a copy left here is removed by the next run.
  try { await env.USERS_KV.delete(DELETION_KV_KEY); } catch (e) { console.error("Finished deletion still in KV:", e); }
  console.warn("Scheduled deletion complete:", JSON.stringify(removed));
  return true;
}

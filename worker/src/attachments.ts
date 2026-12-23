// --- ATTACHMENTS — Card/job file uploads go to R2 (the same
// BACKUP_BUCKET, under an attachments/ prefix) instead of inline base64
// in the synced data, which would otherwise bloat the Durable Object's
// storage and every snapshot broadcast. The key prefix check on
// download/delete matters: it's what stops these endpoints from being
// used to read/delete backup files out of the same shared bucket.
//
// isSafeInlineImageType() is the one thing standing between an uploader
// and stored XSS: handleAttachmentDownload() serves attacker-controlled
// bytes back to every other teammate who opens the file, so nothing that
// could render/execute as a document (HTML, SVG with embedded <script>,
// anything else) is ever allowed to come back as Content-Disposition:
// inline. Deliberately matches the client's own isImage heuristic
// (file.type.startsWith('image/'), see src/views/board.ts's
// handleAttachmentPanelUpload()) minus svg+xml, rather than an arbitrary
// allowlist, so real photo
// attachments keep rendering as thumbnails exactly as before.
import { jsonResponse } from './http.ts';
import { resolveIdentityFromToken, resolveCaller } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { requireAdmin } from './users-admin.ts';
import { recordAudit, clientIp } from './audit.ts';
import { removeAttachment, openAttachment, listTrash, restoreFromTrash, CLEANUP_STATUS_KEY } from './attachment-files.ts';

// Matches the client's MAX_ATTACHMENT_SIZE (src/views/board.ts).
export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024;

export function isSafeInlineImageType(type: unknown): boolean {
  return typeof type === "string" && type.indexOf("image/") === 0 && type !== "image/svg+xml";
}

export async function handleAttachmentUpload(request: Request, env: Env, corsHeaders: Record<string, string>, url: URL): Promise<Response> {
  // Credentials via headers, not query params — this request's body IS
  // the raw file (streamed straight into R2 below), so there's no JSON
  // body to put them in the way every other POST endpoint does, and a
  // query string would land in Worker access logs like the backup
  // endpoints used to.
  const identity = await resolveIdentityFromToken(env, request.headers.get("X-Aps-Token"));
  if (!identity) return jsonResponse({ error: "Invalid credentials" }, 401, corsHeaders);
  // Same floor as upsertCard/upsertJob over the WebSocket (see
  // MESSAGE_TIER_REQUIREMENTS in room-state.ts) — attaching a file to a
  // card is a content edit, so a read-only viewer shouldn't be able to do
  // it here just because this is a separate REST endpoint rather than a
  // WS message.
  if (!tierAtLeast(identity.role, 'editor')) return jsonResponse({ error: "Insufficient permissions" }, 403, corsHeaders);
  // Matches the client's own MAX_ATTACHMENT_SIZE (src/views/board.ts) —
  // that check is trivially bypassed by calling this endpoint directly,
  // so it needs a server-side floor too. Content-Length is attacker-
  // supplied and not a hard guarantee for a deliberately malformed
  // request, but it stops the realistic cases (a genuine oversized file,
  // or a script honestly reporting size) at no cost to a real upload.
  const declaredLength = parseInt(request.headers.get("Content-Length") || "", 10);
  if (declaredLength && declaredLength > MAX_ATTACHMENT_SIZE_BYTES) {
    return jsonResponse({ error: "File too large (25MB max)" }, 413, corsHeaders);
  }

  const name = url.searchParams.get("name") || "file";
  // The uploader's claimed type is never trusted beyond the inline-image
  // check above — anything else is stored as a generic byte stream, which
  // handleAttachmentDownload() below always forces to download rather
  // than render, regardless of what a future upload claims to be.
  const claimedType = url.searchParams.get("type") || "";
  const storedType = isSafeInlineImageType(claimedType) ? claimedType : "application/octet-stream";
  const dotIdx = name.lastIndexOf(".");
  const ext = dotIdx > -1 ? name.slice(dotIdx) : "";
  const key = "attachments/" + crypto.randomUUID() + ext;

  await env.BACKUP_BUCKET.put(key, request.body, { httpMetadata: { contentType: storedType } });
  return jsonResponse({ key, name }, 200, corsHeaders);
}

export async function handleAttachmentDownload(request: Request, env: Env, corsHeaders: Record<string, string>, url: URL): Promise<Response> {
  const identity = await resolveIdentityFromToken(env, url.searchParams.get("token"));
  if (!identity) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

  const key = url.searchParams.get("key") || "";
  if (!key.startsWith("attachments/")) return new Response("Bad request", { status: 400, headers: corsHeaders });

  const obj = await openAttachment(env, key);
  if (!obj) return new Response("Not found", { status: 404, headers: corsHeaders });

  const storedType = (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream";
  return new Response(obj.body, {
    headers: Object.assign({}, corsHeaders, {
      "Content-Type": storedType,
      "X-Content-Type-Options": "nosniff",
      // Only ever render inline for the same narrow image check enforced
      // at upload time — everything else downloads instead of executing,
      // no matter what content-type ended up stored.
      "Content-Disposition": isSafeInlineImageType(storedType) ? "inline" : "attachment"
    })
  });
}

export async function handleAttachmentDelete(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string; key?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const identity = await resolveCaller(env, body);
  if (!identity) return jsonResponse({ error: "Invalid credentials" }, 401, corsHeaders);
  // Same reasoning as handleAttachmentUpload above — deleting a shared
  // attachment is a content edit, gated the same as the WS content-edit
  // messages.
  if (!tierAtLeast(identity.role, 'editor')) return jsonResponse({ error: "Insufficient permissions" }, 403, corsHeaders);

  const key = body.key || "";
  if (!key.startsWith("attachments/")) return jsonResponse({ error: "Bad key" }, 400, corsHeaders);

  // Kept when another card still uses it (a duplicated job shares its files).
  await removeAttachment(env, key, identity.username);
  return jsonResponse({ success: true }, 200, corsHeaders);
}

// POST { token, restore? }, admins only. Lists the files in the trash and the
// last count of unused ones (attachment-files.ts); with `restore`, one file's
// key, puts that file back.
export async function handleAttachmentTrash(request: Request, env: Env, corsHeaders: Record<string, string>): Promise<Response> {
  let body: { token?: string; restore?: string };
  try { body = await request.json(); } catch (e) { return jsonResponse({ error: "Invalid JSON body" }, 400, corsHeaders); }
  const admin = await requireAdmin(env, await resolveCaller(env, body), corsHeaders);
  if (admin.error) return admin.error;
  if (body.restore === undefined) {
    return jsonResponse({ files: await listTrash(env), unused: JSON.parse((await env.USERS_KV.get(CLEANUP_STATUS_KEY)) || 'null') }, 200, corsHeaders);
  }
  if (!(await restoreFromTrash(env, String(body.restore)))) return jsonResponse({ error: "Not in the trash" }, 404, corsHeaders);
  await recordAudit(env, { user: admin.user!.username, role: 'admin', action: 'Restored an attachment', item: String(body.restore), ip: clientIp(request) });
  return jsonResponse({ success: true }, 200, corsHeaders);
}

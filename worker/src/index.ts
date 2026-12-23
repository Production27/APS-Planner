// ==========================================
// TeamSync — Worker (Durable Objects backend) — entry point / router
// ==========================================
//
// Routes incoming requests to the appropriate handler and re-exports the
// ApsRoom Durable Object class (defined in room-do.ts) so it's included
// in this deployed script. Cloudflare requires a Durable Object's class
// to live in the same deployed script as the binding that references it
// — but that's a bundling requirement, not a source-file one: wrangler
// bundles a Worker's local ES module imports into one script
// automatically, so the implementation is split across the sibling files
// in this directory.
//
// Bindings this worker needs (configured in wrangler.jsonc/the dashboard):
//   APS_ROOM        Durable Object namespace, class name "ApsRoom",
//                    pointing at this same script.
//   ROOM_TOKEN_SECRET  Secret (Settings -> Variables and Secrets) — any
//                    long random string, used to sign/verify room
//                    connection tokens.
//   BACKUP_BUCKET, USERS_KV  R2 bucket and KV namespace used for backups
//                    and user accounts respectively.
//
// Attachments (card/job file uploads) live in R2 under an attachments/
// prefix in the same BACKUP_BUCKET, rather than inline base64 in the
// synced data — see attachments.ts.

import { getRoomStub } from './room-stub.ts';
import { findRoute } from './routes.ts';
import { tooMany } from './rate-limit.ts';
import { closedAnswer, isClosed } from './closing.ts';
import { changeAccount } from './accounts.ts';
import { runBackup } from './backup.ts';
import { runDueDeletion } from './compliance.ts';
import { tendTrash, weeklyOrphanCount } from './attachment-files.ts';
import { noticeUncollected } from './saw-files.ts';
import { fetchWithConnector } from './mcp/oauth.ts';
import { handleInboundEmail } from './claude-mail.ts';
export { ApsRoom } from './room-do.ts';

// --- THE ROUTER --- every app route (listed in routes.ts). The Worker's fetch
// (below) puts the Claude connector's OAuth layer (mcp/oauth.ts) in front of
// it; that layer answers only its own paths and hands everything else here
// unchanged.
const router = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      // X-Aps-Token — attachment upload sends the session token as a
      // header instead of a query param (its POST body is the raw file
      // bytes, not JSON, so there's no body field to put it in) — see
      // handleAttachmentUpload().
      "Access-Control-Allow-Headers": "Content-Type, X-Aps-Token",
      "Cache-Control": "no-store",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    // Realtime room connection — the client opens a WebSocket here with
    // ?token=... (minted by POST / below). Auth is checked by the
    // Durable Object itself on upgrade, not here; this just routes to
    // the one shared room instance.
    if (url.pathname === "/room" && request.headers.get("Upgrade") === "websocket") {
      return getRoomStub(env).fetch(request);
    }

    const found = findRoute(request.method, url.pathname);
    if (found) return found.run({ request, env, cors: corsHeaders, ctx, url });

    return new Response("Not found", { status: 404, headers: corsHeaders });
  }
};

// --- WORKER ENTRYPOINTS ---
export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // A due "delete all our data" request runs here, instead of that run's
    // backup (see runDueDeletion() in compliance.ts).
    if (await runDueDeletion(env)) return;
    // Account changes KV refused earlier go first, so they are in the backup.
    await changeAccount(env, { op: 'flush' });
    // Before the backup, so it has today's stages (the 06:00 UTC run is just
    // after midnight in Minnesota).
    try { await getRoomStub(env).fetch('https://internal/internal/stage-day', { method: 'POST' }); } catch (e) { console.error('Stages not caught up:', e); }
    const { failed } = await runBackup(env);
    try { await noticeUncollected(env); } catch (e) { console.error('Saw files check failed:', e); }
    // Attached files: only after the backups, and never in their way.
    try {
      await tendTrash(env);
      if (!Object.keys(failed).length) await weeklyOrphanCount(env);
    } catch (e) { console.error('Attachment clean-up failed:', e); }
    if (Object.keys(failed).length) throw new Error('Backup failed: ' + JSON.stringify(failed));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return (await closedAnswer(request, env)) || (await tooMany(request, env)) || fetchWithConnector(request, env, ctx, router);
  },

  // Mail to claude@useteamsync.com (claude-mail.ts).
  async email(message: ForwardableEmailMessage, env: Env, ctx: ExecutionContext): Promise<void> {
    if (await isClosed(env)) { message.setReject('This mailbox is closed'); return; }
    await handleInboundEmail(message as unknown as Parameters<typeof handleInboundEmail>[0], env);
  }
};

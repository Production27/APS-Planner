// --- CLAUDE CONNECTOR: the /mcp endpoint ---
// Reached only with a valid access token: the OAuth library (oauth.ts)
// checks it and hands over the grant's props in ctx.props. On every call
// the grant and the account are loaded fresh, so a Disconnect, removing
// someone, resetting their password, or changing their role or project
// applies on the next call (as soon as KV has the change, usually at once).
import { currentUser } from '../accounts.ts';
import { getRoomStub } from '../room-stub.ts';
import { getMaintenanceStatus } from '../maintenance.ts';
import { handleMcpHttp } from './protocol.ts';
import { resourceMetadataUrl, LAST_USED_PREFIX, LAST_USED_EVERY_MS } from './policy.ts';
import type { GrantProps } from './policy.ts';
import type { McpUser } from './schedule.ts';
import type { ToolContext, RoomGateway } from './tools.ts';
import type { McpMessage } from '../room-do.ts';
import type { HubSnapshot } from '../hub.ts';
import { mergeWebPlans, readWebPlans } from '../hub.ts';
import type { DailyReport, ReportRead } from '../report.ts';

type ConnectorCtx = ExecutionContext & { props?: unknown; auth?: { token?: string } };

// The account a grant acts for, as it is now, or null if the grant no
// longer counts: the account was removed (or removed and re-added), or its
// password was reset after the grant was made.
export async function currentConnectorUser(env: Env, props: unknown): Promise<McpUser | null> {
  const p = props as Partial<GrantProps> | null | undefined;
  if (!p || typeof p.username !== 'string' || !p.username) return null;
  const user = await currentUser(env, p.username);
  if (!user) return null;
  const grantedAt = typeof p.grantedAt === 'number' ? p.grantedAt : 0;
  if (typeof user.tokensValidAfter === 'number' && grantedAt < user.tokensValidAfter) return null;
  if (typeof user.createdAt === 'number' && grantedAt < user.createdAt) return null;
  return { username: user.username, displayName: user.displayName, role: user.role, assignedProjectId: user.assignedProjectId || null };
}

// The identity connector writes carry into the room (see applyAsUser()):
// the person, plus "(via Claude)" on the name everyone sees and in the audit.
export function connectorAttachment(user: McpUser, via = 'Claude') {
  return {
    username: user.username,
    displayName: user.displayName + ' (via ' + via + ')',
    role: user.role,
    assignedProjectId: user.assignedProjectId,
    ip: 'claude-connector',
    via,
    view: null,
    projectId: null,
  };
}

export function roomGateway(env: Env, user: McpUser, via = 'Claude'): RoomGateway {
  const attachment = connectorAttachment(user, via);
  const call = async (path: string, body: unknown) => {
    const res = await getRoomStub(env).fetch('https://internal/internal/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('room ' + path + ' answered ' + res.status);
    return res.json();
  };
  return {
    read: () => call('mcp-read', { attachment }) as ReturnType<RoomGateway['read']>,
    apply: (messages: McpMessage[]) => call('mcp-apply', { attachment, messages }) as ReturnType<RoomGateway['apply']>,
  };
}

export function toolContext(env: Env, user: McpUser, via = 'Claude'): ToolContext {
  return {
    user,
    via,
    room: roomGateway(env, user, via),
    hub: async () => {
      const res = await getRoomStub(env).fetch('https://internal/internal/hub-read', { method: 'POST' });
      if (!res.ok) throw new Error('room hub-read answered ' + res.status);
      const snap = await res.json() as HubSnapshot;
      // plans saved in the Bunk Organizer inside TeamSync (R2) beside the office PC's scan
      try { snap.jobs = mergeWebPlans(snap.jobs || [], await readWebPlans(env.BACKUP_BUCKET)); } catch (e) { console.error('web bunk plans:', e); }
      return snap;
    },
    reports: {
      read: async (date?: string) => {
        const res = await getRoomStub(env).fetch('https://internal/internal/report-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: date || '' }) });
        if (!res.ok) throw new Error('room report-read answered ' + res.status);
        return res.json() as Promise<ReportRead>;
      },
      save: async (report: DailyReport) => {
        const res = await getRoomStub(env).fetch('https://internal/internal/report-put', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report }) });
        if (!res.ok) throw new Error('room report-put answered ' + res.status);
      },
    },
    maintenance: () => getMaintenanceStatus(env),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  };
}

function invalidToken(origin: string, description: string): Response {
  return new Response(JSON.stringify({ error: 'invalid_token', error_description: description }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json',
      'WWW-Authenticate': 'Bearer error="invalid_token", error_description="' + description + '", resource_metadata="' + resourceMetadataUrl(origin) + '"',
    },
  });
}

// Access tokens look like "<userId>:<grantId>:<secret>", and the grant is
// stored as "grant:<userId>:<grantId>". Both are the OAuth library's own
// formats (checked against 1.2.4, which package.json pins exactly);
// re-check them when upgrading it.
export function tokenParts(token: unknown): { userId: string; grantId: string } {
  const parts = typeof token === 'string' ? token.split(':') : [];
  return parts.length === 3 ? { userId: parts[0], grantId: parts[1] } : { userId: '', grantId: '' };
}
export function grantIdFromToken(token: unknown): string {
  return tokenParts(token).grantId;
}

// Disconnect deletes the grant at once, but the library finds the grant's
// access tokens with a KV list, which can lag; checking the grant itself on
// every call makes Disconnect take effect on the next call (within KV's own
// propagation, usually immediate, at most about a minute).
async function grantStillExists(env: Env, token: unknown): Promise<boolean> {
  const kv = (env as unknown as { OAUTH_KV?: KVNamespace }).OAUTH_KV;
  const { userId, grantId } = tokenParts(token);
  if (!kv || !userId || !grantId) return false;
  return (await kv.get('grant:' + userId + ':' + grantId)) !== null;
}

async function noteLastUsed(env: Env, grantId: string, now: number): Promise<void> {
  if (!grantId) return;
  try {
    const prev = Number(await env.USERS_KV.get(LAST_USED_PREFIX + grantId)) || 0;
    if (now - prev < LAST_USED_EVERY_MS) return;
    await env.USERS_KV.put(LAST_USED_PREFIX + grantId, String(now), { expirationTtl: 40 * 24 * 60 * 60 });
  } catch (e) {
    console.error('Connector last-used write failed:', e);
  }
}

export const mcpApiHandler = {
  async fetch(request: Request, env: Env, ctx: ConnectorCtx): Promise<Response> {
    const origin = new URL(request.url).origin;
    const token = ctx.auth && ctx.auth.token;
    let user: McpUser | null;
    try {
      user = (await grantStillExists(env, token)) ? await currentConnectorUser(env, ctx.props) : null;
    } catch (e) {
      console.error('Connector: account check failed:', e);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'TeamSync couldn\'t check your account just now. Try again in a moment.' } }), { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '5' } });
    }
    if (!user) return invalidToken(origin, 'This TeamSync connection is no longer valid. Connect again.');
    const used = noteLastUsed(env, grantIdFromToken(token), Date.now());
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(used); else await used;
    return handleMcpHttp(request, async () => toolContext(env, user));
  },
};

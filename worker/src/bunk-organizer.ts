// --- BUNK ORGANIZER INSIDE TEAMSYNC ---
// Karl 2026-12-08: "my plan is to access every tool completely thru TeamSync". The Bunk Organizer runs on
// Cloudflare as its own Worker + container (repo Documents/bunk-organizer, folder cloud/, Worker
// aps-bunk-organizer, no address of its own). This Worker is its only door:
//
//   POST /bo/open {token}       the app asks to open it: checks the sign-in (editor or above) and gives back
//                               a link with a pass in it: /bo/s/<pass>/  (12 hours)
//   ANY  /bo/s/<pass>/<path>    the Bunk Organizer page and its requests: the pass is checked (and that the
//                               person still exists with editor or above) on every request, then passed on
//                               to the Bunk Organizer through the BUNK_ORGANIZER service binding.
//
// The pass sits in the path, not in a cookie, so the page works inside TeamSync's frame (a cookie from this
// address would be a third-party cookie there) and its own requests (relative "api/...") carry it along.
// The page may only be framed by TeamSync's own app.
import { signRoomToken, verifyRoomToken } from './room-token.ts';
import { resolveCaller, getUser } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { timingSafeEqualStr } from './users.ts';

// env.BUNK_ORGANIZER (the service binding) comes from wrangler.jsonc via `wrangler types`; missing = switched off.

export const BO_MIN_ROLE = 'editor';
const PASS_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY = 100 * 1024 * 1024;
export const BO_FRAME_ANCESTORS = "'self' https://app.useteamsync.com https://production27.github.io http://localhost:* http://127.0.0.1:*";

function passKey(env: Env): string {
  return String(env.ROOM_TOKEN_SECRET || '') + '|bunk-organizer-pass';
}

function json(data: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
}

export async function handleBunkOrganizerOpen(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  let body: { token?: string };
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400, cors); }
  const caller = await resolveCaller(env, body);
  const user = caller ? await getUser(env, caller.username) : null;
  if (!user) return json({ error: 'Invalid credentials' }, 401, cors);
  if (!tierAtLeast(user.role, BO_MIN_ROLE)) return json({ error: 'The Bunk Organizer is for people who can change the schedule. Ask an admin.' }, 403, cors);
  if (!env.BUNK_ORGANIZER) return json({ error: 'The Bunk Organizer isn\'t switched on in TeamSync yet.', off: true }, 503, cors);
  if (!env.ROOM_TOKEN_SECRET) return json({ error: 'not set up' }, 503, cors);
  const pass = await signRoomToken(passKey(env), { purpose: 'bunk-organizer', username: user.username }, PASS_TTL_MS);
  return json({ url: new URL('/bo/s/' + pass + '/', request.url).toString() }, 200, cors);
}

function page(status: number, text: string): Response {
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Bunk Organizer</title><body style="font:16px system-ui,sans-serif;margin:40px;color:#1F2329">' +
    '<p>' + text.replace(/[<>&]/g, '') + '</p></body>';
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': 'frame-ancestors ' + BO_FRAME_ANCESTORS } });
}

// Headers passed on to the Bunk Organizer: what its pages send, nothing about this Worker's own sign-ins.
const PASS_ON = ['content-type', 'content-length', 'x-filename', 'accept', 'range'];

export async function handleBunkOrganizerProxy(request: Request, env: Env, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/bo\/s\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)(\/.*)?$/);
  if (!m) return page(404, 'Not found.');
  if (!m[2]) return Response.redirect(new URL('/bo/s/' + m[1] + '/', url).toString() + url.search, 302);
  const pass = env.ROOM_TOKEN_SECRET ? await verifyRoomToken(passKey(env), m[1]) : null;
  if (!pass || pass.purpose !== 'bunk-organizer' || typeof pass.username !== 'string') {
    return page(401, 'This Bunk Organizer link has run out. Open the Bunk Organizer again from TeamSync.');
  }
  const user = await getUser(env, pass.username);
  if (!user || !tierAtLeast(user.role, BO_MIN_ROLE)) return page(403, 'You can\'t open the Bunk Organizer any more. Ask an admin.');
  if (!env.BUNK_ORGANIZER) return page(503, 'The Bunk Organizer isn\'t switched on in TeamSync yet.');
  const rest = m[2];
  if (rest.startsWith('/_store/') || rest.startsWith('/__')) return page(404, 'Not found.');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return page(413, 'That file is too big.');
  const headers = new Headers();
  PASS_ON.forEach((h) => { const v = request.headers.get(h); if (v) headers.set(h, v); });
  headers.set('X-BO-User', user.username);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let res: Response;
  try {
    res = await env.BUNK_ORGANIZER.fetch(new Request('http://bunk-organizer' + rest + url.search, {
      method: request.method, headers, body: hasBody ? request.body : undefined,
      duplex: 'half',               // a streamed body (Node asks for it; Workers ignore it)
    } as RequestInit));
  } catch (e) {
    console.error('bunk organizer:', e);
    return page(502, 'The Bunk Organizer is starting up or didn\'t answer. Wait a few seconds and reload.');
  }
  const out = new Response(res.body, res);
  out.headers.set('Content-Security-Policy', 'frame-ancestors ' + BO_FRAME_ANCESTORS);
  out.headers.set('Referrer-Policy', 'no-referrer');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  if (!out.headers.has('Cache-Control')) {
    // the program's own files (scripts, styles, icons) may be kept by the browser for 10 minutes; anything else is fresh
    const file = request.method === 'GET' && res.status === 200 && !rest.startsWith('/api/') && /\.(js|css|svg|png|ico)$/.test(rest);
    out.headers.set('Cache-Control', file ? 'private, max-age=600' : 'no-store');
  }
  return out;
}

// For checking it works without anyone's login: the office PC's hub key, a few read-only addresses only.
//   GET /bo/probe?path=api/recent   Authorization: Bearer <HUB_SYNC_TOKEN>
// __sync = copy changed saved jobs out to lasting storage now (__sync-full: every file), with a report.
const PROBE_PATHS: Record<string, string> = { 'api/ping': 'api/ping', 'api/recent': 'api/recent', 'api/version': 'api/version', '__sync': '__sync', '__sync-full': '__sync?full=1', 'api/reopen': 'api/reopen', 'api/status': 'api/status' };
export async function handleBunkOrganizerProbe(request: Request, env: Env, url: URL): Promise<Response> {
  const secret = env.HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32 || !given || !timingSafeEqualStr(given, secret)) return new Response('unauthorized', { status: 401 });
  const path = url.searchParams.get('path') || '';
  if (!Object.prototype.hasOwnProperty.call(PROBE_PATHS, path)) return new Response('not allowed', { status: 400 });
  if (!env.BUNK_ORGANIZER) return new Response('not switched on', { status: 503 });
  const t = Date.now();
  let target = 'http://bunk-organizer/' + PROBE_PATHS[path];
  let init: RequestInit = { headers: { 'X-BO-User': 'probe' } };
  // opening a saved job and reading its status (with its saved file) change nothing in it
  if (path === 'api/reopen') init = { method: 'POST', headers: { 'X-BO-User': 'probe', 'Content-Type': 'application/json' }, body: JSON.stringify({ key: url.searchParams.get('key') || '' }) };
  if (path === 'api/status') target += '?job=' + encodeURIComponent(url.searchParams.get('job') || '');
  const res = await env.BUNK_ORGANIZER.fetch(new Request(target, init));
  return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json', 'X-BO-Ms': String(Date.now() - t) } });
}

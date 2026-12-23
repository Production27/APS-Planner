// --- WHO MAY CALL A ROUTE ---
// Every handler is made with one of the functions below, which checks the
// caller before the handler runs and stamps the handler with what it checked.
// The route table (routes.ts) states the same thing next to the path, and the
// two have to agree or it doesn't compile, so a handler can't be added without
// a check or listed as something it isn't.
//
//   anyone()    no sign-in; reads the JSON body
//   signedIn()  reads the JSON body, then the account behind its session token
//               as it is right now, once: 'user' (any account), 'editor', 'admin'
//   withKey()   Authorization: Bearer, the office PC's ('hub') or a saw's ('saw')
//   checks()    the handler does its own checking, for the few with another shape
import { jsonResponse } from './http.ts';
import { tierAtLeast } from './tiers.ts';
import { resolveUser, timingSafeEqualStr } from './users.ts';
import { confirmedUser, currentUser } from './accounts.ts';
import { CLOSED_MESSAGE, deletion } from './closing.ts';
import type { UserRecord } from './types.ts';

export type Auth = 'public' | 'user' | 'editor' | 'admin' | 'hub' | 'saw' | 'user+hub';
export type Checked<A extends Auth, F> = F & { auth: A };
type Cors = Record<string, string>;
export type AppHandler = (request: Request, env: Env, cors: Cors, ctx?: ExecutionContext) => Promise<Response>;

export interface OpenCall<B> { request: Request; env: Env; cors: Cors; ctx: ExecutionContext | undefined; body: B }
export interface Call<B> extends OpenCall<B> { user: UserRecord }

export function checks<A extends Auth, F extends object>(auth: A, fn: F): Checked<A, F> {
  return Object.assign(fn, { auth }) as Checked<A, F>;
}

async function readJson<B>(request: Request, cors: Cors): Promise<{ body: B } | { bad: Response }> {
  try { return { body: await request.json() as B }; } catch (e) { return { bad: jsonResponse({ error: 'Invalid JSON body' }, 400, cors) }; }
}

export function anyone<B>(fn: (call: OpenCall<B>) => Promise<Response>): Checked<'public', AppHandler> {
  return checks('public', async (request: Request, env: Env, cors: Cors, ctx?: ExecutionContext) => {
    const got = await readJson<B>(request, cors);
    return 'bad' in got ? got.bad : fn({ request, env, cors, ctx, body: got.body });
  });
}

// The room object didn't answer who this is: it is closed (closing.ts), or
// something is wrong for the moment.
export async function cannotCheck(env: Env, cors: Cors): Promise<Response> {
  const res = await deletion(env, { op: 'get' }).catch(() => null);
  return jsonResponse({ error: res && res.scheduled && res.scheduled.startedAt ? CLOSED_MESSAGE : "TeamSync can't check who is an admin right now. Try again in a moment." }, 503, cors);
}

export interface SignedInOptions {
  // What someone below the role is told.
  denied?: string;
}
export function signedIn<A extends 'user' | 'editor' | 'admin', B>(auth: A, fn: (call: Call<B>) => Promise<Response>, opts: SignedInOptions = {}): Checked<A, AppHandler> {
  const denied = opts.denied || (auth === 'admin' ? 'Admin access required' : 'Insufficient permissions');
  return checks(auth, async (request: Request, env: Env, cors: Cors, ctx?: ExecutionContext) => {
    const got = await readJson<B & { token?: string }>(request, cors);
    if ('bad' in got) return got.bad;
    // What only an admin may do is never decided on an old copy of the account.
    let user: UserRecord | null;
    try { user = await resolveUser(env, got.body && got.body.token, (u) => (auth === 'admin' ? confirmedUser : currentUser)(env, u)); } catch (e) {
      if (auth !== 'admin') throw e;
      console.error('Admin rights could not be checked:', e);
      return cannotCheck(env, cors);
    }
    if (!user) return jsonResponse({ error: 'Invalid credentials' }, 401, cors);
    if (auth !== 'user' && !tierAtLeast(user.role, auth)) return jsonResponse({ error: denied }, 403, cors);
    return fn({ request, env, cors, ctx, body: got.body, user });
  });
}

const SECRETS = { hub: 'HUB_SYNC_TOKEN', saw: 'SAW_SYNC_TOKEN' } as const;
export type KeyHolder = keyof typeof SECRETS;

export function bearerOf(request: Request): string {
  const auth = request.headers.get('Authorization') || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}
// 'unset': this server has no such key yet (or one too short to be real).
export function checkKey(request: Request, env: Env, who: KeyHolder): 'ok' | 'wrong' | 'unset' {
  const secret = (env as unknown as Record<string, string | undefined>)[SECRETS[who]] || '';
  if (secret.length < 32) return 'unset';
  const given = bearerOf(request);
  return given && timingSafeEqualStr(given, secret) ? 'ok' : 'wrong';
}
// `unset` is what is said, with a 503, while the key isn't set up; null says
// the same as for a wrong key.
export function withKey<A extends KeyHolder, R extends unknown[]>(who: A, unset: string | null, fn: (request: Request, env: Env, ...rest: R) => Promise<Response>): Checked<A, (request: Request, env: Env, ...rest: R) => Promise<Response>> {
  return checks(who, async (request: Request, env: Env, ...rest: R) => {
    const key = checkKey(request, env, who);
    if (key === 'unset' && unset !== null) return jsonResponse({ error: unset }, 503, {});
    if (key !== 'ok') return jsonResponse({ error: 'unauthorized' }, 401, {});
    return fn(request, env, ...rest);
  });
}

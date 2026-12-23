// --- RATE LIMITS ---
// Cloudflare's rate-limit bindings (wrangler.jsonc "ratelimits"), on the paths
// anyone can call without being signed in. They blunt a flood; the lockout
// after wrong passwords (users.ts) stays the real guard against guessing.
//
// The whole shop shares one internet address, so the per-address limit is far
// above what everyone signing in at once needs, and the tight one is per
// person: address + username. When the binding is missing, fails, or there is
// no address (tests, local runs), everything is allowed.
//   RL_ADDRESS  120 a minute for one address on one path
//   RL_PERSON   15 a minute for one address trying one username
type Limiter = { limit(o: { key: string }): Promise<{ success: boolean }> };

// An IPv6 connection usually has a whole /64 to itself: count that as one address.
export function addressKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return full.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, '')).join(':');
}

async function allowed(env: Env, binding: 'RL_ADDRESS' | 'RL_PERSON', request: Request, what: string): Promise<boolean> {
  const limiter = (env as unknown as Record<string, Limiter | undefined>)[binding];
  const ip = request.headers.get('CF-Connecting-IP');
  if (!limiter || !ip) return true;
  try { return (await limiter.limit({ key: what + '|' + addressKey(ip) })).success; } catch (e) {
    console.error('Rate limit check failed:', e);
    return true;
  }
}

export function personAllowed(env: Env, request: Request, username: string): Promise<boolean> {
  return allowed(env, 'RL_PERSON', request, 'sign-in|' + username);
}

const LIMITED: Record<string, string> = { '/': 'POST', '/auth': 'POST', '/auth/mfa': 'POST', '/report-error': 'POST', '/register': 'POST', '/sso/google/start': 'GET' };

// Runs before everything else (index.ts), /register included, which the
// connector's OAuth layer answers. null = carry on.
export async function tooMany(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (LIMITED[path] !== request.method) return null;
  if (await allowed(env, 'RL_ADDRESS', request, path === '/' ? '/auth' : path)) return null;
  const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Retry-After': '60' };
  const error = 'Too many requests. Try again in a minute.';
  if (request.method === 'GET') return new Response(error, { status: 429, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(JSON.stringify({ error }), { status: 429, headers: { ...headers, 'Content-Type': 'application/json' } });
}

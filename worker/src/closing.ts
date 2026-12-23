// --- CLOSED WHILE EVERYTHING IS DELETED ---
// From the moment a due "delete all our data" starts (runDueDeletion() in
// compliance.ts) until it has finished, nothing may be read or written, or a
// half-emptied room would be filled again. Two locks:
//   - this one, in the Worker: the schedule in KV says it has started. KV takes
//     up to a minute to show that everywhere, so the deletion waits that out;
//   - the room objects themselves (/internal/wipe?step=close, room-do.ts),
//     which refuse everything else at once.
export const DELETION_KV_KEY = 'data-deletion-scheduled';
export interface ScheduledDeletion { requestedBy: string; requestedAt: number; executeAt: number; startedAt?: number }

export async function getScheduledDeletion(env: Env): Promise<ScheduledDeletion | null> {
  const raw = await env.USERS_KV.get(DELETION_KV_KEY);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    return d && typeof d.executeAt === 'number' ? d : null;
  } catch (e) {
    return null;
  }
}

// Asked on every request, so remembered for a few seconds.
const REMEMBER_MS = 10 * 1000;
const seen = new WeakMap<object, { at: number; closed: boolean }>();
export async function isClosed(env: Env): Promise<boolean> {
  if (!env.USERS_KV) return false;
  const known = seen.get(env.USERS_KV);
  if (known && Date.now() - known.at < REMEMBER_MS) return known.closed;
  try {
    const d = await getScheduledDeletion(env);
    const closed = !!(d && d.startedAt);
    seen.set(env.USERS_KV, { at: Date.now(), closed });
    return closed;
  } catch (e) { return known ? known.closed : false; } // the objects still refuse
}

export async function closedAnswer(request: Request, env: Env): Promise<Response | null> {
  if (request.method === 'OPTIONS' || new URL(request.url).pathname === '/health' || !(await isClosed(env))) return null;
  return new Response(JSON.stringify({ error: 'TeamSync is closed: all company data is being deleted.' }), {
    status: 503, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}

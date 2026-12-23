// --- FILES FROM THE SAWS ---
// The saw PCs send copies of EasyFrame's own files (batches, completion log, settings, libraries) and
// of APS Saw's recordings, so nobody has to carry a USB stick (Karl, 2026-12-23). The sender is
// aps-hub/saw-report/saw_files.ps1; the office PC collects with aps-hub/tools/pull_saw_files.py.
// This is only a drop box: a file stays in R2 under 'sawfiles/' until the office PC has it, checked,
// and says so.
//
//   POST /hub/saw/file        Bearer SAW_SYNC_TOKEN   body = the gzipped file (or its new end)
//        X-Saw, X-Path (URI encoded, relative), X-Mtime, X-Size, X-Offset, X-Sha256 (of the body)
//   GET  /hub/saw/files       Bearer HUB_SYNC_TOKEN   what is waiting, oldest first
//   GET  /hub/saw/file?key=   Bearer HUB_SYNC_TOKEN   one file, as sent
//   POST /hub/saw/files/done  Bearer HUB_SYNC_TOKEN   { keys } - collected, delete them
//
// The saws' key can add a file and nothing else: it cannot list, read, replace or delete.
import { timingSafeEqualStr } from './users.ts';
import { recordAudit } from './audit.ts';

export const SAW_FILES_PREFIX = 'sawfiles/';
const MAX_BYTES = 60 * 1024 * 1024;

const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

function refused(request: Request, secret: string): Response | null {
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);
  return null;
}

// "Batches/Batch_x/Batch_x.xml": relative, no way out of the saw's own folder on the office PC.
export function cleanSawPath(raw: string): string {
  let p = '';
  try { p = decodeURIComponent(raw); } catch (e) { return ''; }
  p = p.replace(/\\/g, '/');
  if (!p || p.length > 400 || /[\u0000-\u001f\u007f<>:"|?*]/.test(p) || p.startsWith('/')) return '';
  if (p.split('/').some((s) => !s || s === '.' || s === '..' || /[. ]$/.test(s))) return '';
  return p;
}

const whole = (v: string | null) => (v && /^\d{1,15}$/.test(v) ? Number(v) : -1);

export async function handleSawFilePut(request: Request, env: Env): Promise<Response> {
  const no = refused(request, (env as unknown as { SAW_SYNC_TOKEN?: string }).SAW_SYNC_TOKEN || '');
  if (no) return no;
  const saw = (request.headers.get('X-Saw') || '').trim();
  const path = cleanSawPath(request.headers.get('X-Path') || '');
  const sha = (request.headers.get('X-Sha256') || '').toLowerCase();
  const mtime = request.headers.get('X-Mtime') || '';
  const size = whole(request.headers.get('X-Size')), offset = whole(request.headers.get('X-Offset') || '0');
  const length = whole(request.headers.get('Content-Length'));
  if (!/^[A-Za-z0-9 _-]{1,40}$/.test(saw)) return json({ error: 'X-Saw' }, 400);
  if (!path) return json({ error: 'X-Path' }, 400);
  if (!/^[0-9a-f]{64}$/.test(sha)) return json({ error: 'X-Sha256' }, 400);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(mtime)) return json({ error: 'X-Mtime' }, 400);
  if (size < 0 || offset < 0 || offset > size) return json({ error: 'X-Size / X-Offset' }, 400);
  if (length <= 0 || !request.body) return json({ error: 'empty' }, 400);
  if (length > MAX_BYTES) return json({ error: 'too large' }, 413);
  // the time first, so a listing comes in the order sent
  const key = SAW_FILES_PREFIX + new Date().toISOString() + '-' + crypto.randomUUID();
  try {
    // R2 refuses the file when what arrived is not what the saw sent
    await env.BACKUP_BUCKET.put(key, request.body, {
      sha256: sha,
      httpMetadata: { contentType: 'application/gzip' },
      customMetadata: { saw, path: encodeURIComponent(path), mtime, size: String(size), offset: String(offset), sha256: sha },
    });
  } catch (e) {
    console.error('saw file:', e);
    return json({ error: 'not stored' }, 500);
  }
  return json({ ok: true }, 200);
}

const hub = (request: Request, env: Env) => refused(request, (env as unknown as { HUB_SYNC_TOKEN?: string }).HUB_SYNC_TOKEN || '');

export async function handleSawFileList(request: Request, env: Env): Promise<Response> {
  const no = hub(request, env);
  if (no) return no;
  const files: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUP_BUCKET.list({ prefix: SAW_FILES_PREFIX, include: ['customMetadata'], cursor });
    page.objects.forEach((o) => {
      const m = o.customMetadata || {};
      files.push({ key: o.key, bytes: o.size, saw: m.saw, path: decodeURIComponent(m.path || ''), mtime: m.mtime, size: Number(m.size), offset: Number(m.offset), sha256: m.sha256 });
    });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && files.length < 5000);
  return json({ files }, 200);
}

export async function handleSawFileGet(request: Request, env: Env, url: URL): Promise<Response> {
  const no = hub(request, env);
  if (no) return no;
  const key = url.searchParams.get('key') || '';
  if (!key.startsWith(SAW_FILES_PREFIX)) return json({ error: 'key' }, 400);
  const obj = await env.BACKUP_BUCKET.get(key);
  if (!obj) return json({ error: 'not found' }, 404);
  return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
}

export async function handleSawFilesDone(request: Request, env: Env): Promise<Response> {
  const no = hub(request, env);
  if (no) return no;
  let body: unknown;
  try { body = await request.json(); } catch (e) { return json({ error: 'bad json' }, 400); }
  const keys = (body as { keys?: unknown } | null)?.keys;
  // one key outside the drop box and nothing is deleted: the backups live in the same bucket
  if (!Array.isArray(keys) || !keys.length || keys.length > 1000 || !keys.every((k) => typeof k === 'string' && k.startsWith(SAW_FILES_PREFIX) && k.length > SAW_FILES_PREFIX.length)) return json({ error: 'keys' }, 400);
  await env.BACKUP_BUCKET.delete(keys as string[]);
  return json({ ok: true, deleted: keys.length }, 200);
}

// Each scheduled run: files the office PC hasn't fetched for a week mean its
// collector has stopped. The admins are told, once a week. Nothing is ever
// deleted here: these can be the only copy.
const WAITING_DAYS = 7;
const NOTICE_KEY = 'saw-files-notice';
export async function noticeUncollected(env: Env, now = Date.now()): Promise<boolean> {
  // Names start with the time sent, so the first is the oldest.
  const page = await env.BACKUP_BUCKET.list({ prefix: SAW_FILES_PREFIX, limit: 1 });
  const oldest = page.objects.length ? new Date(page.objects[0].uploaded).getTime() : now;
  if (now - oldest < WAITING_DAYS * 86400000) return false;
  if (now - (Number(await env.USERS_KV.get(NOTICE_KEY)) || 0) < WAITING_DAYS * 86400000) return false;
  await env.USERS_KV.put(NOTICE_KEY, String(now));
  await recordAudit(env, { user: 'TeamSync', action: 'Saw files not collected', details: 'The office PC has not picked up the files the saws sent since ' + new Date(oldest).toISOString().slice(0, 10) + '. Nothing is lost; check that its collector is running.' });
  return true;
}

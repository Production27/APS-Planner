// --- CLAUDE'S MAILBOX (claude@useteamsync.com) ---
// Claude's daily update goes to the owner by email, and the owner can reply
// to it. Both directions run through here, so no one's own mailbox is read:
//
//   out: POST /hub/mail/send-report   today's saved report (report.ts) as an email
//        POST /hub/mail/send          one reply
//        Sent with the CLAUDE_MAIL send_email binding, which wrangler.jsonc
//        locks to ONE destination address. Nothing here can mail anyone else.
//   in:  the Worker's email() handler. Mail to claude@useteamsync.com that
//        really comes from the owner's address is kept and the office PC is
//        pinged over the WebSocket it holds open (GET /hub/mail/listen), so
//        nothing has to keep checking. The PC reads it (POST /hub/mail/pending),
//        has Claude answer, sends the answer and marks it done (POST /hub/mail/done).
//
// All /hub/mail/* routes take Bearer HUB_SYNC_TOKEN, like /hub/sync.
//
// Storage: a separate instance of the room Durable Object ('aps-claude-mail'),
// so mail never sits in, or is backed up with, the schedule.
import PostalMime from 'postal-mime';
import { EmailMessage } from 'cloudflare:email';
import { timingSafeEqualStr } from './users.ts';
import { getRoomStub } from './room-stub.ts';
import { centralDay } from './central-day.ts';
import type { DailyReport } from './report.ts';
import type { KvStorage } from './room-storage.ts';
import { fmtDay } from './mcp/schedule.ts';

export const CLAUDE_ADDRESS = 'claude@useteamsync.com';
export const OWNER_ADDRESS = 'production@aps-cut.com';
const FROM_NAME = 'Claude at APS';
const MAIL_PREFIX = 'mail|in|';
const MAIL_KEPT = 40;
const MAX_RAW = 2 * 1024 * 1024;
const MAX_TEXT = 12000;
const MAX_SEND = 60000;

export interface InMail { id: string; receivedAt: number; subject: string; text: string; messageId: string; references: string }

export function mailStub(env: Env): DurableObjectStub {
  return env.APS_ROOM.get(env.APS_ROOM.idFromName('aps-claude-mail'));
}

const oneLine = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const msgId = (v: unknown) => { const s = oneLine(v, 400); return /^<[^<>\s]{1,300}>$/.test(s) ? s : ''; };
const refs = (v: unknown) => oneLine(v, 4000).split(/\s+/).filter((r) => /^<[^<>\s]{1,300}>$/.test(r)).slice(-20).join(' ');

// ---- In: is this really the owner? ----
// The receiving server (Cloudflare) writes its verdict in the TOPMOST
// Authentication-Results header; anything below it came with the message and
// proves nothing. The verdict has to pass for the owner's own domain.
export function senderVerified(headers: { key: string; value: string }[], owner: string): boolean {
  // (the domain has to end there: not "aps-cut.com.evil.com")
  const domain = owner.slice(owner.indexOf('@') + 1).toLowerCase().replace(/[.]/g, '\\.') + '(?![\\w.-])';
  const top = headers.find((h) => h.key === 'authentication-results' || h.key === 'arc-authentication-results');
  if (!top) return false;
  const v = top.value.toLowerCase();
  if (new RegExp('dmarc=pass[^;]*header\\.from=' + domain + '\\b').test(v)) return true;
  if (new RegExp('dkim=pass[^;]*header\\.d=' + domain + '\\b').test(v)) return true;
  return new RegExp('spf=pass[^;]*smtp\\.mailfrom=(?:[^;\\s]*@)?' + domain + '\\b').test(v);
}

// The new part of a reply: what is above the quoted earlier mail.
export function newText(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const cut = lines.findIndex((l, i) =>
    /^On .{5,200}wrote:\s*$/.test(l.trim()) ||
    (/^On .{5,200}$/.test(l.trim()) && /wrote:\s*$/.test((lines[i + 1] || '').trim())) ||
    /^-{2,}\s*(Original|Forwarded) message\s*-{2,}/i.test(l.trim()) ||
    /^From:\s.*useteamsync\.com/i.test(l.trim()));
  const top = (cut === -1 ? lines : lines.slice(0, cut)).filter((l) => !/^>/.test(l.trim()));
  return top.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface InboundMessage { from: string; to: string; raw: ReadableStream | ArrayBuffer | Uint8Array; rawSize?: number; setReject(reason: string): void }

// Returns why a message was refused, or '' when it was kept.
export async function handleInboundEmail(message: InboundMessage, env: Env): Promise<string> {
  const refuse = (why: string) => { try { message.setReject('Not accepted'); } catch (e) { /* already answered */ } console.warn('claude mail refused: ' + why); return why; };
  if ((message.to || '').toLowerCase() !== CLAUDE_ADDRESS) return refuse('wrong address');
  if ((message.from || '').toLowerCase() !== OWNER_ADDRESS) return refuse('envelope sender is not the owner');
  if (message.rawSize && message.rawSize > MAX_RAW) return refuse('too large');
  const raw = message.raw instanceof ReadableStream ? await new Response(message.raw).arrayBuffer() : message.raw;
  if ((raw as ArrayBuffer).byteLength > MAX_RAW) return refuse('too large');
  const mail = await PostalMime.parse(raw as ArrayBuffer);
  const from = (mail.from && mail.from.address || '').toLowerCase();
  if (from !== OWNER_ADDRESS) return refuse('From is not the owner');
  if (!senderVerified(mail.headers as { key: string; value: string }[], OWNER_ADDRESS)) return refuse('sender not verified');
  // An automatic answer (out of office, a bounce) is not the owner talking.
  const auto = mail.headers.find((h) => h.key === 'auto-submitted');
  if (auto && !/^no\b/i.test(auto.value.trim())) return refuse('automatic message');
  const body = (mail.text || (mail.html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')).slice(0, 200000);
  const text = newText(body).slice(0, MAX_TEXT);
  if (!text) return refuse('empty');
  const now = Date.now();
  const item: InMail = {
    id: now.toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    receivedAt: now, subject: oneLine(mail.subject, 300), text,
    messageId: msgId(mail.messageId), references: refs(mail.references),
  };
  const res = await mailStub(env).fetch('https://internal/internal/mail-put', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mail: item }) });
  if (!res.ok) throw new Error('claude mail could not be stored');   // the sending server retries
  return '';
}

// ---- Storage + the ping (inside the Durable Object) ----
export async function putMail(storage: KvStorage, mail: InMail): Promise<void> {
  await storage.put({ [MAIL_PREFIX + mail.id]: mail });
  const rows = await storage.list<InMail>({ prefix: MAIL_PREFIX });
  const old = Array.from(rows.keys()).sort().reverse().slice(MAIL_KEPT);
  if (old.length) await storage.delete(old);
}
export async function listMail(storage: KvStorage): Promise<InMail[]> {
  const rows = await storage.list<InMail>({ prefix: MAIL_PREFIX });
  return Array.from(rows.values()).sort((a, b) => a.receivedAt - b.receivedAt);
}
export async function doneMail(storage: KvStorage, id: string): Promise<void> {
  if (/^[a-z0-9-]{1,40}$/.test(id)) await storage.delete([MAIL_PREFIX + id]);
}

// ---- Out ----
const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const wrap76 = (s: string) => (s.match(/.{1,76}/g) || ['']).join('\r\n');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// A header value with anything beyond plain ASCII goes as RFC 2047 words.
const encWord = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : (s.match(/[\s\S]{1,30}/gu) || []).map((p) => '=?UTF-8?B?' + b64(p) + '?=').join('\r\n ');

export interface OutMail { subject: string; text: string; html?: string; inReplyTo?: string; references?: string }
export function buildRaw(m: OutMail, now: number, id: string): string {
  const boundary = 'aps-' + id;
  const html = m.html || '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45">' + esc(m.text).split(/\n{2,}/).map((p) => '<p>' + p.replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
  const head = [
    'From: ' + FROM_NAME + ' <' + CLAUDE_ADDRESS + '>',
    'To: ' + OWNER_ADDRESS,
    'Subject: ' + encWord(oneLine(m.subject, 250) || 'APS update'),
    'Message-ID: <' + id + '@useteamsync.com>',
    'Date: ' + new Date(now).toUTCString().replace('GMT', '+0000'),
    'MIME-Version: 1.0',
  ];
  const irt = msgId(m.inReplyTo);
  if (irt) { head.push('In-Reply-To: ' + irt); head.push('References: ' + (refs(m.references) + ' ' + irt).trim()); }
  head.push('Content-Type: multipart/alternative; boundary="' + boundary + '"');
  const part = (type: string, body: string) => '--' + boundary + '\r\nContent-Type: ' + type + '; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrap76(b64(body)) + '\r\n';
  return head.join('\r\n') + '\r\n\r\n' + part('text/plain', m.text) + part('text/html', html) + '--' + boundary + '--\r\n';
}

export async function sendToOwner(env: Env, m: OutMail): Promise<void> {
  if (!env.CLAUDE_MAIL) throw new Error('email sending is not set up');
  const id = crypto.randomUUID();
  await env.CLAUDE_MAIL.send(new EmailMessage(CLAUDE_ADDRESS, OWNER_ADDRESS, buildRaw(m, Date.now(), id)));
}

// The saved report as an email: a headline, then one line per job.
export function reportMail(r: DailyReport): OutMail {
  const need = r.sections.filter((s) => s.tone === 'critical').reduce((n, s) => n + s.items.length, 0);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(r.date + 'T12:00:00Z').getUTCDay()] + ' ' + fmtDay(r.date);
  const split = (t: string) => { const c = t.indexOf(': '); return c > 0 && c <= 70 ? [t.slice(0, c), t.slice(c + 2)] : ['', t]; };
  const text: string[] = [r.headline], html: string[] = ['<p style="font-size:16px"><b>' + esc(r.headline) + '</b></p>'];
  r.sections.forEach((s) => {
    text.push('', s.title.toUpperCase() + ' (' + s.items.length + ')');
    html.push('<p style="margin:18px 0 4px"><b>' + esc(s.title) + ' (' + s.items.length + ')</b></p><ul style="margin:0;padding-left:20px">');
    s.items.forEach((it) => {
      const [name, what] = split(it.text);
      const tag = it.tag ? ' (' + it.tag + ')' : '';
      text.push('- ' + (name ? name + tag + ': ' + what : what + tag));
      html.push('<li style="margin:4px 0">' + (name ? '<b>' + esc(name) + '</b>' + esc(tag) + ': ' + esc(what) : esc(what + tag)) + '</li>');
    });
    html.push('</ul>');
  });
  const foot = 'Reply to this email to ask about a job or to change what this update covers.';
  text.push('', foot);
  html.push('<p style="margin-top:22px;color:#666;font-size:13px">' + foot + '</p>');
  return {
    subject: 'APS update, ' + day + ': ' + (need ? need + (need === 1 ? ' needs you' : ' need you') : 'nothing needs you'),
    text: text.join('\n'),
    html: '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#111">' + html.join('') + '</div>',
  };
}

// ---- /hub/mail/* (the office PC) ----
export async function handleHubMail(request: Request, env: Env, path: string): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const secret = env.HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'hub is not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);

  if (path === 'listen') {
    if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'expected a websocket' }, 426);
    return mailStub(env).fetch('https://internal/internal/mail-listen', { headers: { Upgrade: 'websocket' } });
  }
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);
  let body: Record<string, unknown> = {};
  const raw = await request.text();
  if (raw.length > MAX_SEND * 3) return json({ error: 'too large' }, 413);
  if (raw) { try { body = JSON.parse(raw); } catch (e) { return json({ error: 'bad json' }, 400); } }
  const post = (p: string, b: unknown) => mailStub(env).fetch('https://internal/internal/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

  if (path === 'pending') return json(await (await post('mail-list', {})).json(), 200);
  if (path === 'done') { await post('mail-done', { id: String(body.id || '') }); return json({ ok: true }, 200); }
  try {
    if (path === 'send') {
      const text = typeof body.text === 'string' ? body.text.slice(0, MAX_SEND).trim() : '';
      if (!text) return json({ error: 'text is required' }, 400);
      await sendToOwner(env, { subject: String(body.subject || ''), text, inReplyTo: String(body.inReplyTo || ''), references: String(body.references || '') });
      return json({ ok: true }, 200);
    }
    if (path === 'send-report') {
      const res = await getRoomStub(env).fetch('https://internal/internal/report-read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const got = await res.json() as { report: DailyReport | null };
      const today = centralDay(Date.now());
      if (!got.report || got.report.date !== today) return json({ error: 'no report was saved for ' + today }, 409);
      const m = reportMail(got.report);
      await sendToOwner(env, m);
      return json({ ok: true, subject: m.subject }, 200);
    }
  } catch (e) {
    console.error('claude mail send failed:', e);
    return json({ error: 'not sent: ' + (e instanceof Error ? e.message : String(e)).slice(0, 300) }, 502);
  }
  return json({ error: 'not found' }, 404);
}

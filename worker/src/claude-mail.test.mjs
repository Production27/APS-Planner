// Claude's mailbox (claude-mail.ts): who may write to it, what is kept of a
// reply, and what goes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { senderVerified, newText, buildRaw, reportMail, handleInboundEmail, handleHubMail, OWNER_ADDRESS, CLAUDE_ADDRESS } from './claude-mail.ts';

const TOKEN = 'h'.repeat(40);
const CF = 'mx.cloudflare.net; dkim=pass header.d=aps-cut.com header.s=google; dmarc=pass header.from=aps-cut.com policy.dmarc=none; spf=pass smtp.mailfrom=production@aps-cut.com';

function rawMail({ from = OWNER_ADDRESS, auth = CF, extra = '', body = 'Where is Modern Roots at?\r\n\r\nOn Thu, Dec 10, 2026 at 6:00 AM Claude at APS <claude@useteamsync.com> wrote:\r\n> 4 jobs need you.\r\n' } = {}) {
  return new TextEncoder().encode(
    (auth ? 'Authentication-Results: ' + auth + '\r\n' : '') + extra +
    'From: Karl <' + from + '>\r\nTo: ' + CLAUDE_ADDRESS + '\r\nSubject: Re: APS update, Thu Dec 10: 4 need you\r\nMessage-ID: <abc123@mail.gmail.com>\r\nReferences: <first@useteamsync.com>\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n' + body).buffer;
}
function makeEnv() {
  const stored = [], sent = [];
  const stub = { fetch: async (url, init) => { stored.push({ url, body: init && init.body ? JSON.parse(init.body) : null }); return new Response(JSON.stringify({ mail: [], report: { date: '2000-01-01', headline: 'x', sections: [] } }), { status: 200 }); } };
  const env = { HUB_SYNC_TOKEN: TOKEN, APS_ROOM: { idFromName: (n) => n, get: () => stub }, CLAUDE_MAIL: { send: async (m) => { sent.push(m); } } };
  return { env, stored, sent };
}
const inbound = (over = {}) => Object.assign({ from: OWNER_ADDRESS, to: CLAUDE_ADDRESS, raw: rawMail(), rejected: '', setReject(r) { this.rejected = r; } }, over);

test('senderVerified: only the top verdict counts, and only for the owner domain', () => {
  const h = (v) => [{ key: 'received', value: 'x' }, { key: 'authentication-results', value: v }];
  assert.equal(senderVerified(h(CF), OWNER_ADDRESS), true);
  assert.equal(senderVerified(h('mx.cloudflare.net; spf=pass smtp.mailfrom=production@aps-cut.com'), OWNER_ADDRESS), true);
  assert.equal(senderVerified(h('mx.cloudflare.net; dkim=fail; spf=fail smtp.mailfrom=aps-cut.com; dmarc=fail header.from=aps-cut.com'), OWNER_ADDRESS), false);
  assert.equal(senderVerified(h('mx.cloudflare.net; dkim=pass header.d=evil.com; spf=pass smtp.mailfrom=evil.com'), OWNER_ADDRESS), false);
  assert.equal(senderVerified(h('mx.cloudflare.net; dmarc=pass header.from=aps-cut.com.evil.com'), OWNER_ADDRESS), false);
  // a verdict the sender wrote into the message sits below the real one
  assert.equal(senderVerified([{ key: 'authentication-results', value: 'mx.cloudflare.net; spf=fail smtp.mailfrom=evil.com' }, { key: 'authentication-results', value: CF }], OWNER_ADDRESS), false);
  assert.equal(senderVerified([], OWNER_ADDRESS), false);
});

test('newText keeps what was written above the quoted update', () => {
  assert.equal(newText('Stop telling me about tickets.\n\nOn Thu, Dec 10, 2026 at 6:00 AM Claude at APS <claude@useteamsync.com> wrote:\n> 4 jobs need you.\n> more'), 'Stop telling me about tickets.');
  assert.equal(newText('Line one\n> quoted\nLine two'), 'Line one\nLine two');
  assert.equal(newText('Just a question'), 'Just a question');
});

test('inbound: verified mail from the owner is kept; anything else is refused', async () => {
  let t = makeEnv(), m = inbound();
  assert.equal(await handleInboundEmail(m, t.env), '');
  assert.equal(m.rejected, '');
  assert.equal(t.stored.length, 1);
  assert.match(t.stored[0].url, /mail-put$/);
  assert.equal(t.stored[0].body.mail.text, 'Where is Modern Roots at?');
  assert.equal(t.stored[0].body.mail.messageId, '<abc123@mail.gmail.com>');
  assert.equal(t.stored[0].body.mail.references, '<first@useteamsync.com>');

  const refused = async (over, why) => { t = makeEnv(); m = inbound(over); assert.match(await handleInboundEmail(m, t.env), why); assert.equal(m.rejected, 'Not accepted'); assert.equal(t.stored.length, 0); };
  await refused({ from: 'someone@evil.com' }, /envelope/);
  await refused({ to: 'support@useteamsync.com' }, /wrong address/);
  await refused({ raw: rawMail({ from: 'someone@evil.com' }) }, /From is not/);
  await refused({ raw: rawMail({ auth: '' }) }, /not verified/);
  await refused({ raw: rawMail({ auth: 'mx.cloudflare.net; spf=fail smtp.mailfrom=production@aps-cut.com; dkim=none; dmarc=fail header.from=aps-cut.com' }) }, /not verified/);
  await refused({ raw: rawMail({ extra: 'Auto-Submitted: auto-replied\r\n' }) }, /automatic/);
  await refused({ raw: rawMail({ body: '> only a quote\r\n' }) }, /empty/);
});

test('outgoing mail: one fixed recipient, a reply threads on the message it answers, headers cannot be injected', () => {
  const raw = buildRaw({ subject: 'Re: APS update\r\nBcc: someone@evil.com', text: 'Modern Roots is in Cut.\n\nPanel starts Monday.', inReplyTo: '<abc123@mail.gmail.com>', references: '<first@useteamsync.com> not-an-id' }, Date.UTC(2026, 11, 10, 12), 'id1');
  const head = raw.slice(0, raw.indexOf('\r\n\r\n'));
  assert.match(head, /^From: Claude at APS <claude@useteamsync\.com>\r\nTo: production@aps-cut\.com\r\n/);
  assert.match(head, /\r\nSubject: Re: APS update Bcc: someone@evil\.com\r\n/);
  assert.doesNotMatch(head, /\r\nBcc:/i);
  assert.match(head, /\r\nIn-Reply-To: <abc123@mail\.gmail\.com>\r\nReferences: <first@useteamsync\.com> <abc123@mail\.gmail\.com>\r\n/);
  assert.match(head, /\r\nMessage-ID: <id1@useteamsync\.com>\r\n/);
  const parts = raw.split('--aps-id1');
  assert.equal(parts.length, 4);
  assert.equal(Buffer.from(parts[1].split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8'), 'Modern Roots is in Cut.\n\nPanel starts Monday.');
  assert.match(Buffer.from(parts[2].split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8'), /<p>Modern Roots is in Cut\.<\/p><p>Panel starts Monday\.<\/p>/);
});

test('the report as an email: a count in the subject, one line per job', () => {
  const m = reportMail({ date: '2026-12-10', headline: '2 jobs need you.', writtenAt: 1, by: 'Karl', sections: [
    { title: 'Needs you', tone: 'critical', items: [{ text: 'Garage: no design yet.', tag: 'Cut Fri' }, { text: 'Bids are waiting on <prices>.' }] },
    { title: 'Coming this week', tone: 'info', items: [{ text: 'Modern Roots: delivery.', tag: 'Mon' }] },
  ] });
  assert.equal(m.subject, 'APS update, Thu Dec 10: 2 need you');
  assert.match(m.text, /NEEDS YOU \(2\)\n- Garage \(Cut Fri\): no design yet\.\n- Bids are waiting on <prices>\./);
  assert.match(m.html, /<li[^>]*><b>Garage<\/b> \(Cut Fri\): no design yet\.<\/li>/);
  assert.match(m.html, /Bids are waiting on &lt;prices&gt;\./);
  assert.match(reportMail({ date: '2026-12-10', headline: 'Quiet.', writtenAt: 1, by: 'K', sections: [{ title: 'Moved', tone: 'good', items: [{ text: 'A: b' }] }] }).subject, /nothing needs you$/);
});

test('/hub/mail: needs the hub token; send goes out through the locked binding; a stale report is not sent', async () => {
  const call = (env, path, body, token = TOKEN) => handleHubMail(new Request('https://x/hub/mail/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body || {}) }), env, path);
  const t = makeEnv();
  assert.equal((await call(t.env, 'pending', {}, 'wrong')).status, 401);
  assert.equal((await call(t.env, 'send', { text: 'hi' }, '')).status, 401);
  assert.equal(t.sent.length, 0);
  assert.equal((await call(t.env, 'pending')).status, 200);
  assert.equal((await call(t.env, 'send', { subject: 'Re: x', text: 'Answer.', inReplyTo: '<abc123@mail.gmail.com>' })).status, 200);
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].to, OWNER_ADDRESS);
  assert.equal(t.sent[0].from, CLAUDE_ADDRESS);
  assert.equal((await call(t.env, 'send', { text: '  ' })).status, 400);
  assert.equal((await call(t.env, 'send-report')).status, 409);   // the stored report is from another day
  assert.equal(t.sent.length, 1);
  assert.equal((await call(t.env, 'nothing')).status, 404);
});

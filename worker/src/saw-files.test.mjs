// node --import ./worker/test-setup.mjs --test worker/src/saw-files.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cleanSawPath, handleSawFilePut, handleSawFileList, handleSawFileGet, handleSawFilesDone } from './saw-files.ts';

const SAW = 's'.repeat(40), HUB = 'h'.repeat(40);
function bucket() {
  const m = new Map();
  return {
    m,
    async put(key, body, opt) {
      const buf = Buffer.from(await new Response(body).arrayBuffer());
      if (createHash('sha256').update(buf).digest('hex') !== opt.sha256) throw new Error('checksum');
      m.set(key, { buf, opt });
    },
    async list({ prefix }) { return { truncated: false, objects: [...m].filter(([k]) => k.startsWith(prefix)).sort().map(([key, v]) => ({ key, size: v.buf.length, customMetadata: v.opt.customMetadata })) }; },
    async get(key) { const v = m.get(key); return v ? { body: v.buf } : null; },
    async delete(keys) { keys.forEach((k) => m.delete(k)); },
  };
}
const env = () => ({ SAW_SYNC_TOKEN: SAW, HUB_SYNC_TOKEN: HUB, BACKUP_BUCKET: bucket() });
const put = (body, over = {}, token = SAW) => new Request('https://x/hub/saw/file', { method: 'POST', body, headers: { Authorization: 'Bearer ' + token, 'X-Saw': 'Saw 2', 'X-Path': encodeURIComponent('Batches/B 1/B 1.xml'), 'X-Mtime': '2026-12-23T07:00:00', 'X-Size': '9', 'X-Offset': '0', 'X-Sha256': createHash('sha256').update(body).digest('hex'), 'Content-Length': String(body.length), ...over } });
const get = (path, token = HUB) => new Request('https://x' + path, { headers: { Authorization: 'Bearer ' + token } });

test('a file goes in, is listed, read and cleared', async () => {
  const e = env();
  assert.equal((await handleSawFilePut(put('hello'), e)).status, 200);
  const { files } = await (await handleSawFileList(get('/hub/saw/files'), e)).json();
  assert.equal(files.length, 1);
  assert.deepEqual([files[0].saw, files[0].path, files[0].size, files[0].offset], ['Saw 2', 'Batches/B 1/B 1.xml', 9, 0]);
  const u = new URL('https://x/hub/saw/file?key=' + encodeURIComponent(files[0].key));
  assert.equal(await (await handleSawFileGet(get(u.pathname + u.search), e, u)).text(), 'hello');
  const done = (keys, token = HUB) => handleSawFilesDone(new Request('https://x/', { method: 'POST', body: JSON.stringify({ keys }), headers: { Authorization: 'Bearer ' + token } }), e);
  assert.equal((await done([files[0].key], SAW)).status, 401);
  assert.equal((await done([files[0].key])).status, 200);
  assert.equal(e.BACKUP_BUCKET.m.size, 0);
});
test("the saws' key cannot list or read, the office key cannot add", async () => {
  const e = env();
  assert.equal((await handleSawFileList(get('/hub/saw/files', SAW), e)).status, 401);
  const u = new URL('https://x/hub/saw/file?key=sawfiles/a');
  assert.equal((await handleSawFileGet(get('/', SAW), e, u)).status, 401);
  assert.equal((await handleSawFilePut(put('x', {}, HUB), e)).status, 401);
});
test('backups in the same bucket are out of reach', async () => {
  const e = env();
  e.BACKUP_BUCKET.m.set('backups/one', { buf: Buffer.from('b'), opt: {} });
  const u = new URL('https://x/hub/saw/file?key=backups/one');
  assert.equal((await handleSawFileGet(get('/'), e, u)).status, 400);
  const r = await handleSawFilesDone(new Request('https://x/', { method: 'POST', body: JSON.stringify({ keys: ['sawfiles/a', 'backups/one'] }), headers: { Authorization: 'Bearer ' + HUB } }), e);
  assert.equal(r.status, 400);
  assert.equal(e.BACKUP_BUCKET.m.size, 1);
});
test('a damaged file, a bad path and a file too large are refused', async () => {
  const e = env();
  assert.equal((await handleSawFilePut(put('x', { 'X-Sha256': '0'.repeat(64) }), e)).status, 500);
  assert.equal((await handleSawFilePut(put('x', { 'X-Path': encodeURIComponent('../a') }), e)).status, 400);
  assert.equal((await handleSawFilePut(put('x', { 'Content-Length': '99999999' }), e)).status, 413);
  assert.equal(e.BACKUP_BUCKET.m.size, 0);
  for (const p of ['..%2Fa', 'C%3A%5Ca', '%2Fa', 'a%2F%2Fb', 'a%2F..%2Fb', 'a.', '%E0%A4%A']) assert.equal(cleanSawPath(p), '');
  assert.equal(cleanSawPath('Batches%5CB%5CB.xml'), 'Batches/B/B.xml');
});

test('files nobody collected for a week: the admins are told once a week, and nothing is deleted', async () => {
  const { noticeUncollected } = await import('./saw-files.ts');
  const { makeFakeR2 } = await import('./test-fakes.mjs');
  const kv = new Map(), now = Date.now(), DAY = 86400e3;
  const env = { BACKUP_BUCKET: makeFakeR2(), USERS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); } }, APS_ROOM: { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('{}') }) } };
  assert.equal(await noticeUncollected(env, now), false, 'nothing waiting');
  env.BACKUP_BUCKET.set('sawfiles/2026-12-01T', 'x', { uploaded: new Date(now - 6 * DAY) });
  assert.equal(await noticeUncollected(env, now), false);
  assert.equal(await noticeUncollected(env, now + 2 * DAY), true);
  assert.match(kv.get('admin_notices'), /Saw files not collected/);
  assert.equal(await noticeUncollected(env, now + 3 * DAY), false);
  assert.equal(await noticeUncollected(env, now + 10 * DAY), true);
  assert.equal(env.BACKUP_BUCKET.store.size, 1);
});

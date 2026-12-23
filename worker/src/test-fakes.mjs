// Shared in-memory stand-ins for Durable Object state/storage and
// WebSockets, for the worker's node:test suites (no real DO runtime in
// plain Node). The storage fake implements exactly what room-storage.ts
// uses — get / put(entries) / delete(keys) / list({prefix, start,
// startAfter, end, limit}) / transaction() — with transactions that roll
// back on error, like the real thing.

export function makeFakeStorage(opts = {}) {
  let store = new Map();
  let getCalls = 0;
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const storage = {
    async get(key) { getCalls++; return clone(store.get(key)); },
    async put(keyOrEntries, value) {
      if (opts.putFails) throw new Error('simulated storage.put failure');
      if (typeof keyOrEntries === 'string') store.set(keyOrEntries, clone(value));
      else for (const [k, v] of Object.entries(keyOrEntries)) store.set(k, clone(v));
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      let n = 0;
      for (const k of list) if (store.delete(k)) n++;
      return Array.isArray(keys) ? n : n > 0;
    },
    async list({ prefix = '', start, startAfter, end, limit } = {}) {
      const out = new Map();
      for (const k of [...store.keys()].sort()) {
        if (!k.startsWith(prefix)) continue;
        if (start !== undefined && k < start) continue;
        if (startAfter !== undefined && k <= startAfter) continue;
        if (end !== undefined && k >= end) continue;
        if (limit !== undefined && out.size >= limit) break;
        out.set(k, clone(store.get(k)));
      }
      return out;
    },
    alarm: null,
    async setAlarm(at) { storage.alarm = at; },
    async deleteAlarm() { storage.alarm = null; },
    async deleteAll() { store = new Map(); },
    async transaction(closure) {
      const snapshot = new Map([...store].map(([k, v]) => [k, clone(v)]));
      try { return await closure(storage); } catch (e) { store = snapshot; throw e; }
    },
  };
  return {
    storage,
    get _store() { return store; },
    get _getCalls() { return getCalls; },
  };
}

export function makeFakeState(wsList = [], opts = {}) {
  const fake = makeFakeStorage(opts);
  return {
    storage: fake.storage,
    getWebSockets() { return wsList; },
    get _store() { return fake._store; },
    get _getCalls() { return fake._getCalls; },
  };
}

export function makeFakeWs(attachment) {
  const sent = [];
  return {
    _attachment: attachment,
    deserializeAttachment() { return this._attachment; },
    serializeAttachment(a) { this._attachment = a; },
    send(payload) { sent.push(JSON.parse(payload)); },
    close(code, reason) { this._closed = { code, reason }; },
    _sent: sent,
    _closed: null,
  };
}

// The room's answer to /internal/account (accounts.ts), for a test whose
// APS_ROOM is a hand-written stand-in: the real AccountStore over the test's
// own KV. Returns undefined for any other address.
const accountStores = new WeakMap();
export async function answerAccount(env, url, init) {
  if (!String(url).endsWith('/internal/account')) return undefined;
  const { AccountStore } = await import('./accounts.ts');
  if (!accountStores.has(env.USERS_KV)) accountStores.set(env.USERS_KV, new AccountStore(makeFakeStorage().storage, env.USERS_KV));
  return new Response(JSON.stringify(await accountStores.get(env.USERS_KV).run(JSON.parse(init.body))));
}

// A stand-in for the R2 bucket. `page` is how many names one list() returns
// (R2 gives at most 1,000). Files are kept as text or bytes with their metadata.
export function makeFakeR2(files = {}, { page = 1000 } = {}) {
  const store = new Map();
  const set = (key, body, o = {}) => store.set(key, { body, uploaded: o.uploaded || new Date(), httpMetadata: o.httpMetadata, customMetadata: o.customMetadata });
  for (const [k, v] of Object.entries(files)) set(k, v);
  const about = (key) => { const f = store.get(key); return { key, size: f.body.length, uploaded: f.uploaded, httpMetadata: f.httpMetadata, customMetadata: f.customMetadata }; };
  const bucket = {
    store, set, putFails: null,
    async list({ prefix = '', cursor, limit = 1000 } = {}) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix) && (!cursor || k > cursor)).sort();
      const n = Math.min(page, limit), got = keys.slice(0, n), truncated = keys.length > n;
      return { objects: got.map(about), truncated, cursor: truncated ? got[n - 1] : undefined };
    },
    async head(key) { return store.has(key) ? about(key) : null; },
    async get(key) {
      if (!store.has(key)) return null;
      const f = store.get(key);
      const res = new Response(f.body);
      return Object.assign(about(key), { body: res.body, text: () => res.text(), arrayBuffer: () => res.arrayBuffer() });
    },
    async put(key, body, o = {}) {
      if (bucket.putFails && bucket.putFails(key)) throw new Error('R2 put failed');
      set(key, typeof body === 'string' ? body : Buffer.from(await new Response(body).arrayBuffer()), o);
      return about(key);
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      if (list.length > 1000) throw new Error('too many keys');
      list.forEach((k) => store.delete(k));
    },
  };
  return bucket;
}

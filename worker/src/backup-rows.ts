// --- THE ROOM'S OTHER ROWS, FOR BACKUPS ---
// Runs inside the Durable Object (room-do.ts, /internal/backup-rows). The
// project data has its own export; this reads and puts back the rows kept
// beside it: panels built, morning reports, saw cut counts and the hub job
// record ("shop"), and the audit trail ("audit"). Nothing else can be read or
// written through here.
import type { KvStorage } from './room-storage.ts';

export type RowPart = 'shop' | 'audit';
export type Row = [string, unknown];
const PREFIXES: Record<RowPart, string[]> = { shop: ['built|', 'hub|', 'rep|', 'saw|'], audit: ['audit|'] };
const LIST = 200;
const PAGE_CHARS = 4 * 1024 * 1024;
const PUT = 128; // storage takes this many keys per call

type ListStorage = { list<T>(o: { prefix: string; start?: string; startAfter?: string; limit?: number }): Promise<Map<string, T>> };

export interface RowsRequest { op?: 'read' | 'replace' | 'add'; part?: RowPart; start?: string; after?: string; rows?: Row[] }
export interface RowsPage { rows: Row[]; cursor: string | null; stamp: string }

export async function backupRows(storage: KvStorage, body: RowsRequest): Promise<{ status: number; data: unknown }> {
  const prefixes = body && body.part && Object.prototype.hasOwnProperty.call(PREFIXES, body.part) ? PREFIXES[body.part] : null;
  if (!prefixes) return { status: 400, data: { error: 'part' } };
  if (body.op === 'read') return { status: 200, data: await readPage(storage, prefixes, body) };

  const rows = body.rows;
  const mine = (k: unknown) => typeof k === 'string' && prefixes.some((p) => k.startsWith(p) && k.length > p.length);
  if (!Array.isArray(rows) || !rows.every((r) => Array.isArray(r) && r.length === 2 && mine(r[0]) && r[1] !== undefined && r[1] !== null)) return { status: 400, data: { error: 'rows' } };

  if (body.op === 'replace' && body.part === 'shop') {
    await storage.transaction(async (txn) => {
      const next = new Set(rows.map((r) => r[0]));
      for (const prefix of prefixes) {
        const gone = Array.from((await txn.list({ prefix })).keys()).filter((k) => !next.has(k));
        for (let i = 0; i < gone.length; i += PUT) await txn.delete(gone.slice(i, i + PUT));
      }
      await putRows(txn, rows);
    });
    return { status: 200, data: { success: true, rows: rows.length } };
  }
  if (body.op === 'add') {
    // Only the rows that are missing; one that is there stays as it is.
    const missing: Row[] = [];
    for (const r of rows) if ((await storage.get(r[0])) === undefined) missing.push(r);
    await putRows(storage, missing);
    return { status: 200, data: { success: true, rows: missing.length } };
  }
  return { status: 400, data: { error: 'op' } };
}

async function putRows(s: KvStorage, rows: Row[]): Promise<void> {
  for (let i = 0; i < rows.length; i += PUT) await s.put(Object.fromEntries(rows.slice(i, i + PUT)));
}

// About 4 MB at a time, in key order. `stamp` changes when a folder scan
// replaced the hub rows, so the reader can tell its pages don't belong together.
async function readPage(storage: KvStorage, prefixes: string[], body: RowsRequest): Promise<RowsPage> {
  const s = storage as unknown as ListStorage;
  const stamp = JSON.stringify((await storage.get('hub|meta')) || null);
  const rows: Row[] = [];
  let chars = 0, after = body.after || '';
  for (const prefix of prefixes) {
    if (after && !after.startsWith(prefix) && after > prefix) continue; // already read
    for (;;) {
      const o: { prefix: string; start?: string; startAfter?: string; limit: number } = { prefix, limit: LIST };
      if (after.startsWith(prefix)) o.startAfter = after; else if (body.start && body.start.startsWith(prefix)) o.start = body.start;
      const got = await s.list<unknown>(o);
      for (const [k, v] of got) { rows.push([k, v]); chars += k.length + JSON.stringify(v).length; after = k; }
      if (got.size < LIST) break;
      if (chars > PAGE_CHARS) return { rows, cursor: after, stamp };
    }
  }
  return { rows, cursor: null, stamp };
}

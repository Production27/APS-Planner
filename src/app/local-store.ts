// The browser's own copy of project data (for instant startup and offline
// viewing) lives in IndexedDB. It used to be in localStorage, which
// browsers cap at about 5 MB per site: roughly 600 jobs. IndexedDB allows
// hundreds of MB. The copy is stored as the same JSON text as before, so
// what gets saved is unchanged; only where it lives moved.
//
// Each copy carries its save time. On a page close, IndexedDB may not
// finish a write, so flushProjectsToLocalCache() (src/app/project.ts)
// also writes localStorage there when the data fits. Startup reads both
// and uses the newer one.
import { genId } from '../utils/id';

const DB_NAME = 'teamsync-local';
const STORE = 'kv';
const PROJECTS_RECORD = 'projects';
const OPEN_TIMEOUT_MS = 3000;

export interface LocalCopy { text: string; savedAt: number }

// Which open page wrote a copy (takeBackOldCopy()).
const PAGE_ID = genId();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(function (resolve) {
    let done = false;
    const finish = function (db: IDBDatabase | null) { if (!done) { done = true; resolve(db); } };
    // Never let a stuck or blocked database hold up startup.
    setTimeout(function () { finish(null); }, OPEN_TIMEOUT_MS);
    try {
      if (typeof indexedDB === 'undefined') { finish(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { finish(req.result); };
      req.onerror = function () { finish(null); };
      req.onblocked = function () { finish(null); };
    } catch (e) {
      finish(null);
    }
  });
  return dbPromise;
}

export async function readIdbProjects(): Promise<LocalCopy | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise(function (resolve) {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(PROJECTS_RECORD);
      req.onsuccess = function () {
        const v = req.result;
        resolve(v && typeof v.text === 'string' && typeof v.savedAt === 'number' ? v : null);
      };
      req.onerror = function () { resolve(null); };
    } catch (e) {
      resolve(null);
    }
  });
}

// Resolves true once the write is committed, false if it couldn't be.
export async function writeIdbProjects(copy: LocalCopy): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise(function (resolve) {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ text: copy.text, savedAt: copy.savedAt, by: PAGE_ID }, PROJECTS_RECORD);
      tx.oncomplete = function () { resolve(true); takeBackOldCopy(); };
      tx.onerror = function () { resolve(false); };
      tx.onabort = function () { resolve(false); };
    } catch (e) {
      resolve(false);
    }
  });
}

// ---- After "Delete all company data" ----
// The server says when everything was last deleted (sync-wire.ts,
// SnapshotMessage.wiped). A page that was loaded before that still holds the
// old jobs: it saves nothing more, empties what this browser kept, and loads
// again. Until then the server takes no changes from it, because it tells the
// server on every connect which deletion it was loaded after.
const WIPED_KEY = 'aps-planner:wiped';
const KEPT = ['gantt_session_token_v1', 'gantt_username_v1', 'gantt_display_name_v1', 'gantt_dark_mode_v1'];
function storedWipe(): number {
  try { return Number(localStorage.getItem(WIPED_KEY)) || 0; } catch (e) { return 0; }
}
export const loadedAfterWipe = storedWipe();
let startingClean = false;
// False once this page's data is from before a deletion, also when another tab found out first.
export function mayKeepLocally(): boolean {
  return !startingClean && storedWipe() === loadedAfterWipe;
}
// The mark another tab leaves after emptying this browser can arrive here a
// moment late, and this page may have written its old copy in between. Once it
// knows, it takes that copy out again; what another page wrote stays.
async function takeBackOldCopy(): Promise<void> {
  if (storedWipe() === loadedAfterWipe) return;
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const req = store.get(PROJECTS_RECORD);
    req.onsuccess = function () { if (req.result && req.result.by === PAGE_ID) store.delete(PROJECTS_RECORD); };
  } catch (e) { /* closing */ }
}
if (typeof window !== 'undefined') window.addEventListener('storage', function (e) { if (e.key === WIPED_KEY && e.newValue) void takeBackOldCopy(); });
// True only once the copy is seen to be gone. A database that couldn't be
// opened or emptied may still hold the old jobs.
async function emptyLocal(): Promise<boolean> {
  // The sign-in is never taken out, not even for a moment: another open tab
  // would see it gone and ask to sign in.
  Object.keys(localStorage).forEach(function (k) { if (KEPT.indexOf(k) === -1) localStorage.removeItem(k); });
  return emptyDb();
}
async function emptyDb(): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  dbPromise = null;   // an earlier try to open it may have failed
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>(function (resolve) {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    const left = tx.objectStore(STORE).count();
    tx.oncomplete = function () { resolve(left.result === 0); };
    tx.onerror = tx.onabort = function () { resolve(false); };
  });
}
// True if this page has to start clean; it reloads by itself.
export function startCleanAfterWipe(wiped: unknown): boolean {
  if (startingClean) return true;
  if (typeof wiped !== 'number' || !wiped || wiped === loadedAfterWipe) return false;
  startingClean = true;
  const start = async function (): Promise<void> {
    try {
      // Another tab has done it: what is kept now is from after the deletion.
      if (storedWipe() !== wiped) {
        if (!(await emptyLocal())) throw new Error('something is still kept');
        if (storedWipe() !== wiped) localStorage.setItem(WIPED_KEY, String(wiped));
        // Until that mark was there, another open tab could still write its old
        // copy back into the emptied database. Now none can: empty it again.
        if (!(await emptyDb())) { localStorage.removeItem(WIPED_KEY); throw new Error('something is still kept'); }
      }
      window.location.reload();
    } catch (e) {
      console.error('This browser could not be emptied after all company data was deleted; trying again', e);
      setTimeout(start, 5000);
    }
  };
  start();
  return true;
}

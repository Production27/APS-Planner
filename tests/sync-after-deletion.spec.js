const { test, expect } = require('@playwright/test');
const { seededRoom, expectSame, PROJECT } = require('./sync-server');

// After "Delete all company data", browsers that still hold the old jobs (open,
// offline or closed at the time) must not fill the emptied room again.

let room = null;
test.beforeEach(async () => { room = await seededRoom(); });
test.afterEach(async () => { await room.close(); room = null; });

const OLD = /Smith Garage|Lake House|Barn|Test Co|Offline/;
const setNotes = (page, jobId, notes) => page.evaluate(([j, n]) => { findJob(j).job.notes = n; saveJobs(); flushPendingRoomPush(); }, [jobId, notes]);
const stored = async () => JSON.stringify((await room.state()).projects);
const kept = (page) => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('teamsync-local', 1); q.onsuccess = () => r(q.result); });
  const rows = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').getAll(); q.onsuccess = () => r(q.result); });
  db.close();
  return JSON.stringify([rows, Object.assign({}, localStorage), projects]);
});
// The page may reload itself before this call returns, which is what is wanted.
const reconnect = (who) => who.page.evaluate(() => { roomSocket.reconnect(); }).catch((e) => { if (!/navigation|context was destroyed/i.test(String(e))) throw e; });
// Reloaded and connected again, holding nothing from before.
async function startedClean(who) {
  await who.page.waitForFunction(() => Number(localStorage.getItem('aps-planner:wiped')) > 0 && !!window.roomSocket && document.querySelector('#syncDot .sync-pill-label')?.textContent === 'Live', null, { timeout: 20000 });
  await expect.poll(() => kept(who.page), { timeout: 10000 }).not.toMatch(OLD);
}

test('open and offline browsers with unsent changes start clean, and the room stays free of the old jobs', async ({ browser }) => {
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob', web: true });
  await expectSame(room, [alice, bob], PROJECT);
  alice.drop(); bob.drop();
  await setNotes(alice.page, 'job1', 'Offline, never sent');
  await setNotes(bob.page, 'job2', 'Offline, never sent');
  await alice.page.evaluate(() => deleteCardFromShared(activeProjectId, 'card-job3'));
  await bob.closeTab();
  await room.deleteEverything();
  alice.sent = [];

  alice.online = true;
  await reconnect(alice);
  await startedClean(alice);
  expect(JSON.stringify(alice.sent)).not.toMatch(OLD);
  bob.online = true;
  await bob.open({ startsClean: true });
  await startedClean(bob);
  expect(await stored()).not.toMatch(OLD);

  // And the app works from there.
  await alice.page.evaluate(() => { jobs.push({ id: 'new1', name: 'First new job', color: '#1e88e5', archived: false, notes: '', tasks: [{ id: 't1', name: 'Cut', start: '2035-03-01', finish: '2035-03-02', notes: '', order: 0 }] }); saveJobs(); });
  await expect.poll(stored).toContain('First new job');
  await alice.settled();
});

test('two tabs of one browser: the one that finds out later does not put the old jobs back', async ({ browser }) => {
  const first = await room.join(browser, { username: 'alice', web: true });
  const second = await room.join(browser, { username: 'alice', context: first.context, web: true });
  first.drop(); second.drop();
  await setNotes(second.page, 'job1', 'Offline in the second tab');
  await room.deleteEverything();
  first.online = true;
  await reconnect(first);
  await startedClean(first);
  // The second tab, still offline, is edited and closed.
  await setNotes(second.page, 'job2', 'Offline again');
  await second.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await second.page.waitForTimeout(600);
  await expect(kept(first.page)).resolves.not.toMatch(OLD);
  second.online = true;
  await reconnect(second);
  await startedClean(second);
  expect(await stored()).not.toMatch(OLD);
});

test('a browser whose copy could not be emptied does not claim it was, and starts clean once it can', async ({ browser }) => {
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => { flushProjectsToLocalCache(); });
  await alice.page.evaluate(() => { const real = IDBObjectStore.prototype.clear; window.failing = true; IDBObjectStore.prototype.clear = function () { const r = real.call(this); if (window.failing) this.transaction.abort(); return r; }; });
  alice.drop();
  await room.deleteEverything();
  alice.online = true;
  await reconnect(alice);
  await alice.page.waitForTimeout(1500);
  expect(await alice.page.evaluate(() => [localStorage.getItem('aps-planner:wiped'), window.failing])).toEqual([null, true]);
  await alice.page.evaluate(() => { window.failing = false; });
  await startedClean(alice);
});

test('a second tab that hears of the deletion later does not clear what was made since', async ({ browser }) => {
  const first = await room.join(browser, { username: 'alice', web: true });
  const second = await room.join(browser, { username: 'alice', context: first.context, web: true });
  second.drop();
  await room.deleteEverything();
  await startedClean(first);
  await first.page.evaluate(() => localStorage.setItem('aps-planner:made-since', 'yes'));
  second.online = true;
  await reconnect(second);
  await startedClean(second);
  expect(await first.page.evaluate(() => localStorage.getItem('aps-planner:made-since'))).toBe('yes');
});

test('an old copy that another tab writes back while this one is being emptied does not stay', async ({ browser }) => {
  const alice = await room.join(browser, { username: 'alice', web: true });
  // The other tab's write, at the worst moment: just after the emptying, before
  // this browser is marked as emptied.
  await alice.page.evaluate(() => {
    const real = IDBObjectStore.prototype.clear, old = JSON.stringify(projects);
    let done = false;
    IDBObjectStore.prototype.clear = function () {
      const r = real.call(this);
      if (!done) { done = true; this.transaction.db.transaction('kv', 'readwrite').objectStore('kv').put({ text: old, savedAt: Date.now() }, 'projects'); }
      return r;
    };
  });
  await room.deleteEverything();
  await startedClean(alice);
  expect(await stored()).not.toMatch(OLD);
});

test('a tab that learns of the deletion late takes back the old copy it wrote meanwhile', async ({ browser }) => {
  const first = await room.join(browser, { username: 'alice', web: true });
  const second = await room.join(browser, { username: 'alice', context: first.context, web: true });
  second.drop();
  // Its own routine save is done, so it writes only when told to below.
  await second.page.evaluate(() => { flushProjectsToLocalCache(); });
  await second.page.waitForTimeout(600);
  // The mark of the deletion reaches the second tab late.
  await second.page.evaluate(() => {
    const real = Storage.prototype.getItem;
    window.late = true;
    Storage.prototype.getItem = function (k) { return window.late && k === 'aps-planner:wiped' ? null : real.call(this, k); };
    window.addEventListener('storage', (e) => { if (window.late && e.key === 'aps-planner:wiped') e.stopImmediatePropagation(); }, true);
  });
  await room.deleteEverything();
  await startedClean(first);
  // The first tab's own new copy is in already, so nothing else will replace the old one.
  await first.page.evaluate(() => { flushProjectsToLocalCache(); });
  await expect.poll(async () => JSON.parse(await kept(first.page))[0].length).toBe(1);
  await first.page.waitForTimeout(600);
  await second.page.evaluate(() => { flushProjectsToLocalCache(); });
  await expect.poll(() => kept(first.page)).toMatch(OLD);
  await second.page.evaluate(() => { window.late = false; window.dispatchEvent(new StorageEvent('storage', { key: 'aps-planner:wiped', newValue: localStorage.getItem('aps-planner:wiped') })); });
  await expect.poll(() => kept(first.page)).not.toMatch(OLD);
});

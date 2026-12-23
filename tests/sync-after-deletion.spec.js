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
// Reloaded and connected again, holding nothing from before.
async function startedClean(who) {
  await who.page.waitForFunction(() => Number(localStorage.getItem('aps-planner:wiped')) > 0 && !!window.roomSocket && document.querySelector('#syncDot .sync-pill-label')?.textContent === 'Live', null, { timeout: 20000 });
  await expect.poll(() => kept(who.page), { timeout: 10000 }).not.toMatch(OLD);
}

test('open and offline browsers with unsent changes start clean, and the room stays free of the old jobs', async ({ browser }) => {
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  await expectSame(room, [alice, bob], PROJECT);
  alice.drop(); bob.drop();
  await setNotes(alice.page, 'job1', 'Offline, never sent');
  await setNotes(bob.page, 'job2', 'Offline, never sent');
  await alice.page.evaluate(() => deleteCardFromShared(activeProjectId, 'card-job3'));
  await bob.closeTab();
  await room.deleteEverything();
  alice.sent = [];

  alice.online = true;
  await alice.page.evaluate(() => roomSocket.reconnect());
  await startedClean(alice);
  expect(JSON.stringify(alice.sent)).not.toMatch(OLD);
  bob.online = true;
  await bob.open({ waitForLive: false });
  await startedClean(bob);
  expect(await stored()).not.toMatch(OLD);

  // And the app works from there.
  await alice.page.evaluate(() => { jobs.push({ id: 'new1', name: 'First new job', color: '#1e88e5', archived: false, notes: '', tasks: [{ id: 't1', name: 'Cut', start: '2035-03-01', finish: '2035-03-02', notes: '', order: 0 }] }); saveJobs(); });
  await expect.poll(stored).toContain('First new job');
  await alice.settled();
});

test('two tabs of one browser: the one that finds out later does not put the old jobs back', async ({ browser }) => {
  const first = await room.join(browser, { username: 'alice' });
  const second = await room.join(browser, { username: 'alice', context: first.context });
  first.drop(); second.drop();
  await setNotes(second.page, 'job1', 'Offline in the second tab');
  await room.deleteEverything();
  first.online = true;
  await first.page.evaluate(() => roomSocket.reconnect());
  await startedClean(first);
  // The second tab, still offline, is edited and closed.
  await setNotes(second.page, 'job2', 'Offline again');
  await second.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await second.page.waitForTimeout(600);
  await expect(kept(first.page)).resolves.not.toMatch(OLD);
  second.online = true;
  await second.page.evaluate(() => roomSocket.reconnect());
  await startedClean(second);
  expect(await stored()).not.toMatch(OLD);
});

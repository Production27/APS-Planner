const { test, expect } = require('@playwright/test');
const { TestRoom, seededRoom, expectSame, PROJECT } = require('./sync-server');

// What has to hold before TeamSync's sync is released to people who have it
// open all day: old tabs, deletes against edits, crashes, and opening an old
// schedule. Real app + real server code (tests/sync-server.js).

let room = null;
async function start(opts) { room = await seededRoom(opts); return room; }
test.afterEach(async () => { if (room) await room.close(); room = null; });
const setJob = (page, jobId, fields) => page.evaluate(([j, f]) => { Object.assign(findJob(j).job, f); saveJobs(); }, [jobId, fields]);
const push = (page) => page.evaluate(() => flushPendingRoomPush());
const storedJob = async (id) => (await room.project(PROJECT)).jobs[id];
const deleteJob = (page, id) => page.evaluate((j) => { promptDeleteJob(j); executeDelete(); window.dispatchEvent(new Event('pagehide')); }, id);   // no Undo any more
async function remoteCard(id, fields) {
  const card = (await room.project(PROJECT)).boardCards[id];
  return room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'c' + Math.random(), base: { jobs: {}, boardCards: { [id]: card.updatedAt }, calendarEvents: {} }, jobs: [], boardCards: [Object.assign(card, fields)], calendarEvents: [] });
}
// The browser is killed: nothing of what a closing page does gets to happen.
async function crash(client) {
  const kept = await client.page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)));
  await client.page.evaluate(() => { Storage.prototype.setItem = () => {}; Storage.prototype.removeItem = () => {}; });
  await client.page.close({ runBeforeUnload: false });
  return JSON.parse(kept);
}

// ── Old tabs ──

test('with old apps refused, a tab that sends no versions is never let in, says it is offline, and its change is not stored', async ({ browser }) => {
  await start({ refuseOldApps: true });
  const alice = await room.join(browser, { username: 'alice', web: true });
  alice.oldApp = true;
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'From an old tab' });
  await push(alice.page);
  alice.online = true;
  await alice.page.evaluate(() => roomSocket.reconnect());
  await expect.poll(() => alice.refused || 0).toBeGreaterThan(1);
  await expect(alice.page.locator('#syncDot .sync-pill-label')).toHaveText('Offline: 1 change waiting', { timeout: 15000 });
  expect((await storedJob('job1')).notes).toBe('');
  // The reloaded page is the new app: the change goes in after all.
  alice.oldApp = false;
  await alice.closeTab();
  await alice.open();
  await expect.poll(async () => (await storedJob('job1')).notes).toBe('From an old tab');
});

// ── Deletes ──

test('a job deleted offline that a teammate changed meanwhile stays, for everyone, and the person is told', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  alice.drop();
  await deleteJob(alice.page, 'job1');
  await setJob(bob.page, 'job1', { notes: 'Bob needs this one' });
  await bob.settled();
  await alice.restore();
  await expect(alice.page.locator('.sync-notice')).toContainText('“Smith Garage” was not deleted, because someone else changed it');
  await expectSame(room, [alice, bob], PROJECT);
  expect((await storedJob('job1')).notes).toBe('Bob needs this one');
  expect((await room.project(PROJECT)).boardCards['card-job1']).toBeTruthy();
  expect(await alice.page.evaluate(() => !!findJob('job1'))).toBe(true);
});

test('a job and its cards go together: a teammate’s tick on the card keeps both; an unchanged job goes with its card', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  alice.drop();
  await deleteJob(alice.page, 'job1');
  await deleteJob(alice.page, 'job2');
  await remoteCard('card-job1', { description: 'Teammate wrote this' });
  await alice.restore();
  await alice.settled();
  await expectSame(room, [alice, bob], PROJECT);
  const p = await room.project(PROJECT);
  expect(Object.keys(p.jobs).sort()).toEqual(['job1', 'job3']);
  expect(Object.keys(p.boardCards).sort()).toEqual(['card-job1', 'card-job3']);
  expect(p.boardCards['card-job1'].description).toBe('Teammate wrote this');
});

test('deleting a job right after editing it deletes it', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await setJob(alice.page, 'job1', { notes: 'Last words' });
  await push(alice.page);
  await deleteJob(alice.page, 'job1');
  await alice.settled();
  await expectSame(room, [alice], PROJECT);
  expect(await storedJob('job1')).toBeUndefined();
  expect(await alice.notices()).toEqual([]);
});

test('a delete left over from a crash does not remove a job that a backup brought back since', async ({ browser }) => {
  await start();
  const backup = (await room.state()).projects;
  const alice = await room.join(browser, { username: 'alice', web: true });
  await alice.page.evaluate(() => { promptDeleteJob('job1'); executeDelete(); });
  const kept = await crash(alice);
  expect(kept.teamsync_pending_deletes_v1).toContain('job1');
  await room.restoreBackup(backup);
  await alice.open({ beforeLoad: (page) => page.addInitScript((v) => {
    const list = JSON.parse(v).map((p) => Object.assign(p, { until: Date.now() - 1000 }));   // it goes out four seconds after the page is back, once it is connected (sooner, it is set aside instead)
    localStorage.setItem('teamsync_pending_deletes_v1', JSON.stringify(list));
  }, kept.teamsync_pending_deletes_v1) });
  await expect.poll(() => alice.sent.some((m) => m.type === 'deleteFromMap'), { timeout: 15000 }).toBe(true);
  await alice.settled();
  await expect(alice.page.locator('.sync-notice')).toContainText('“Smith Garage” was not deleted, because a backup was restored');
  expect(await storedJob('job1')).toBeTruthy();
  await expect.poll(() => alice.page.evaluate(() => !!findJob('job1'))).toBe(true);
});

test('Undo in one tab brings the job back in the other tab too', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  await alice.page.evaluate(() => { promptDeleteJob('job1'); executeDelete(); });
  const second = await room.join(browser, { username: 'alice', context: alice.context, web: true });
  expect(await second.page.evaluate(() => !!findJob('job1'))).toBe(false);
  await alice.page.locator('.undo-toast-btn').click();
  await expect.poll(() => second.page.evaluate(() => !!findJob('job1'))).toBe(true);
  await expectSame(room, [alice, second], PROJECT);
  expect(await storedJob('job1')).toBeTruthy();
});

test('an empty project with the standard name is not removed by opening the app', async ({ browser }) => {
  await start();
  await room.send({ type: 'upsertProjectBatch', projectId: 'project-empty', msgId: 'e', create: true, name: 'Untitled Project', header: { title: 'Untitled Project' }, base: { jobs: {}, boardCards: {}, calendarEvents: {} }, jobs: [], boardCards: [], calendarEvents: [] });
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.waitForTimeout(500);
  await alice.settled();
  expect((await room.state()).projects['project-empty']).toBeTruthy();
  expect(alice.sent.filter((m) => m.type === 'removeProject')).toEqual([]);
});

// ── Two people, the same job ──

test('two people split the same job at once: one split stands, every dated task is there once, the other person is told', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  const before = (await storedJob('job1')).tasks.map((t) => t.id).sort();
  bob.drop();
  const split = (name) => { const j = findJob('job1').job; splitJobIntoPhases(j); j.phases[0].name = name; addJobPhase(j).name = name + ' 2'; saveJobs(); saveBoardCards(); };
  await alice.page.evaluate(split, 'Alice');
  await alice.settled();
  await bob.page.evaluate(split, 'Bob');
  await push(bob.page);
  await bob.restore();
  await bob.settled();
  await expectSame(room, [alice, bob], PROJECT);
  const p = await room.project(PROJECT), job = p.jobs.job1;
  expect(job.phases.map((x) => x.name)).toEqual(['Alice', 'Alice 2']);
  const dated = job.tasks.concat(...job.phases.map((x) => x.tasks)).filter((t) => t.start).map((t) => t.id).sort();
  expect(dated).toEqual(before);
  const cards = Object.values(p.boardCards).filter((c) => c.jobId === 'job1').map((c) => c.phaseId).sort();
  expect(cards).toEqual(job.phases.map((x) => x.id).sort());
  await expect(bob.page.locator('.sync-notice')).toContainText('phases');
  expect(await alice.notices()).toEqual([]);
});

test('two people put the jobs in another order at once: one order stands and the other person is told', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  const order = (ids) => { jobs.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); saveJobs(); };
  bob.drop();
  await alice.page.evaluate(order, ['job3', 'job1', 'job2']);
  await alice.settled();
  await bob.page.evaluate(order, ['job2', 'job1', 'job3']);
  await push(bob.page);
  await bob.restore();
  await bob.settled();
  await expectSame(room, [alice, bob], PROJECT);
  for (const c of [alice, bob]) expect(await c.page.evaluate(() => jobs.map((j) => j.id))).toEqual(['job3', 'job1', 'job2']);
  await expect(bob.page.locator('.sync-notice')).toContainText('their order was kept');
});

test('the calendar window saves only what was changed in it: a teammate’s move while it was open stays', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => openEditCalendarEvent('ev1'));
  const ev = (await room.project(PROJECT)).calendarEvents.ev1;
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'mv', base: { jobs: {}, boardCards: {}, calendarEvents: { ev1: ev.updatedAt } }, jobs: [], boardCards: [], calendarEvents: [Object.assign(ev, { start: '2035-04-09', time: '13:30', duration: 3 })] });
  await expect.poll(() => alice.page.evaluate(() => calendarEvents.find((e) => e.id === 'ev1').start)).toBe('2035-04-09');
  await alice.page.locator('#ce_title').fill('Safety meeting, yard');
  await alice.page.evaluate(() => saveCalendarEventFromModal());
  await alice.settled();
  expect((await room.project(PROJECT)).calendarEvents.ev1).toMatchObject({ title: 'Safety meeting, yard', start: '2035-04-09', time: '13:30', duration: 3 });
});

// ── Crashes and a full device ──

test('changed, changed back, crash before the server answered: the last value wins', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  alice.lose = (dir, msg) => dir === 'down' && (msg.type === 'ack' || msg.type === 'delta');
  await setJob(alice.page, 'job1', { notes: 'B' });
  await push(alice.page);
  await expect.poll(async () => (await storedJob('job1')).notes).toBe('B');
  await setJob(alice.page, 'job1', { notes: '' });
  await alice.page.waitForTimeout(50);
  const kept = await crash(alice);
  expect(Object.keys(kept).some((k) => k.startsWith('aps-planner:unsent:'))).toBe(true);
  alice.lose = null;
  await alice.open();
  await expect.poll(async () => (await storedJob('job1')).notes).toBe('');
  await expectSame(room, [alice], PROJECT);
});

test('a device without room: the status says changes are not kept there, and what an earlier visit left is not thrown away', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'From the earlier visit' });
  await push(alice.page);
  await alice.closeTab();
  const unsent = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aps-planner:unsent:')).map((k) => localStorage.getItem(k)).join());
  await alice.open({ waitForLive: false, beforeLoad: (page) => page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k.startsWith('aps-planner:unsent:')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
  }) });
  await expect.poll(() => alice.page.evaluate(() => findJob('job1') && findJob('job1').job.notes)).toBe('From the earlier visit');
  await alice.page.waitForTimeout(300);
  expect(await unsent(alice.page)).toContain('From the earlier visit');
  await expect(alice.page.locator('#syncDot .sync-pill-label')).toHaveText('Offline: changes not kept on this device', { timeout: 15000 });
  await alice.restore();
  await alice.settled();
  expect((await storedJob('job1')).notes).toBe('From the earlier visit');
  expect(await unsent(alice.page)).toBe('');
});

// ── Opening a schedule nobody edited ──

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
// Made up, in the shape schedules had before revisions, phases' cards, board
// ids on tasks and checklists per stage existed.
function oldSchedule() {
  const boards = ['Design', 'Cut', 'Panel', 'Deliver'];
  const p = { name: 'Old Co', header: { title: 'Old Co' }, boardColumns: boards.map((label) => ({ id: label.toLowerCase(), label, color: '#1e88e5' })), fieldOptions: {}, jobs: {}, boardCards: {}, calendarEvents: { e1: { id: 'e1', title: 'Old event', start: day(3) } } };
  for (let i = 0; i < 150; i++) {
    const id = 'old' + i;
    const task = (label, k) => ({ id: id + '-t' + k, name: label, start: day(k * 5 - 8 + (i % 9)), finish: day(k * 5 - 5 + (i % 9)), color: '#123456', ...(i % 3 ? { columnId: label.toLowerCase() } : {}) });
    const job = { id, name: 'Old job ' + i, updatedAt: 1000 + i, tasks: boards.slice(0, i % 5 ? 4 : 2).map(task) };
    if (i % 4) job.order = i;
    if (i % 10 === 7) Object.assign(job, { phases: [{ id: id + '-p1', name: 'North', order: 0, tasks: job.tasks }, { id: id + '-p2', name: 'South', order: 1, tasks: [] }], tasks: [] });
    p.jobs[id] = job;
    // Some without a card, some with an old-style checklist, some with two.
    if (i % 6 === 5) continue;
    p.boardCards['oc' + i] = { id: 'oc' + i, jobId: id, title: 'Old job ' + i, column: 'design', updatedAt: 500 + i, ...(i % 2 ? { checklist: [{ id: 'k' + i, text: 'Old item', done: false }] } : { checklists: {} }) };
    if (i % 12 === 0) p.boardCards['dup' + i] = { id: 'dup' + i, jobId: id, title: 'Old job ' + i, column: 'cut', updatedAt: 600 + i, description: 'Its own words', checklists: { cut: [{ id: 'own' + i, text: 'Own item', done: true }] }, attachments: [{ id: 'at' + i, name: 'plan.pdf', key: 'x/plan.pdf' }], customFields: { po: 'P' + i } };
  }
  return p;
}
async function oldRoom() {
  room = new TestRoom();
  await room.start();
  // Stored the way it was then: one entry with everything in it.
  await room.fake.storage.put('room', { projects: { [PROJECT]: oldSchedule() } });
}
const changes = (c) => c.sent.filter((m) => m.type !== 'setPresence').map((m) => m.type);

test('opening an old schedule with 150 jobs as admin, in every view, sends nothing', async ({ browser }) => {
  await oldRoom();
  const before = JSON.stringify((await room.project(PROJECT)).jobs) + JSON.stringify((await room.project(PROJECT)).boardCards);
  const alice = await room.join(browser, { username: 'alice' });
  await expect.poll(() => alice.page.evaluate(() => jobs.length)).toBe(150);
  for (const tab of ['board', 'calendar', 'checklist', 'gantt', 'home']) { await alice.page.evaluate((t) => switchTab(t), tab); await alice.page.waitForTimeout(250); }
  await alice.page.evaluate(() => { openEditCard(boardCards[0].id); });
  await alice.page.waitForTimeout(300);
  await alice.page.evaluate(() => closeCardModal());
  await alice.page.waitForTimeout(500);
  expect(changes(alice)).toEqual([]);
  expect(JSON.stringify((await room.project(PROJECT)).jobs) + JSON.stringify((await room.project(PROJECT)).boardCards)).toBe(before);
  // Every job is complete on screen: four tasks and a card.
  expect(await alice.page.evaluate(() => jobs.filter((j) => (j.phases && j.phases.length ? j.phases[0].tasks : j.tasks).length !== 4 || !boardCards.some((c) => c.jobId === j.id)).length)).toBe(0);
  // A second card with its own content is still there, here and on the server.
  expect(await alice.page.evaluate(() => boardCards.filter((c) => c.id.startsWith('dup')).length)).toBe(13);
  // One real edit sends that job and its card, nothing else.
  await setJob(alice.page, 'old5', { notes: 'Edited' });
  await alice.settled();
  expect(alice.batches().flatMap((b) => b.jobs.map((j) => j.id))).toEqual(['old5']);
  expect([...new Set(alice.batches().flatMap((b) => b.boardCards.map((c) => c.jobId)))]).toEqual(['old5']);
  expect((await room.project(PROJECT)).jobs.old5.notes).toBe('Edited');
});

test('two browsers that disagree on what day it is show the same stages and send nothing', async ({ browser }) => {
  await oldRoom();
  const east = await room.join(browser, { username: 'east', context: await browser.newContext({ timezoneId: 'Pacific/Kiritimati' }) });
  const west = await room.join(browser, { username: 'west', context: await browser.newContext({ timezoneId: 'Pacific/Honolulu' }) });
  for (const c of [east, west]) await c.page.evaluate(() => switchTab('board'));
  await east.page.waitForTimeout(1500);
  const stages = (c) => c.page.evaluate(() => boardCards.map((x) => x.id + ':' + x.column).sort().join());
  expect(await stages(east)).toBe(await stages(west));
  expect([changes(east), changes(west)]).toEqual([[], []]);
});

test('someone who may only comment is not sending stages over and over', async ({ browser }) => {
  await oldRoom();
  await room.addMember('carl', Object.keys((await room.project(PROJECT)).boardCards));
  const carl = await room.join(browser, { username: 'carl', role: 'commenter' });
  await carl.page.evaluate(() => switchTab('board'));
  await carl.page.evaluate(() => { const j = findJob('old1').job; j.comments = [{ id: 'cm1', text: 'Looks good', when: 5, author: 'carl' }]; saveJobs(); });
  await carl.page.waitForTimeout(2500);
  expect(carl.batches().length).toBeLessThanOrEqual(2);
  expect((await room.project(PROJECT)).jobs.old1.comments.map((c) => c.text)).toEqual(['Looks good']);
  expect(await carl.notices()).toEqual([]);
});

const { test, expect } = require('@playwright/test');
const { TestRoom, seededRoom, expectSame, PROJECT } = require('./sync-server');

// The rest of what sync promises: who may send what, mixed app/server
// versions, wrong clocks, sign-in changes, forms and undo while others
// edit, and the connection checks. Same real app + real server code as
// tests/sync-two-browsers.spec.js.

let room = null;
async function start(opts) { room = await seededRoom(opts); return room; }
test.afterEach(async () => { if (room) await room.close(); room = null; });
const setJob = (page, jobId, fields) => page.evaluate(([j, f]) => { Object.assign(findJob(j).job, f); saveJobs(); }, [jobId, fields]);
const push = (page) => page.evaluate(() => flushPendingRoomPush());
const storedJob = async (id) => (await room.project(PROJECT)).jobs[id];
// A change made by something that isn't a browser in this test.
async function remoteJob(id, fields, send = {}) {
  const job = await storedJob(id);
  return room.send(Object.assign({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'r' + Math.random(), base: { jobs: { [id]: job.updatedAt }, boardCards: {}, calendarEvents: {} }, jobs: [Object.assign(job, fields)], boardCards: [], calendarEvents: [] }, send));
}

test('a PC clock that is days off changes nothing', async ({ browser }) => {
  await start();
  const context = await browser.newContext();
  await context.addInitScript(() => { const real = Date.now; Date.now = () => real() - 3 * 24 * 3600 * 1000; });
  const slow = await room.join(browser, { username: 'slow', context });
  const context2 = await browser.newContext();
  await context2.addInitScript(() => { const real = Date.now; Date.now = () => real() + 3 * 24 * 3600 * 1000 / 100; });
  const fast = await room.join(browser, { username: 'fast', context: context2 });
  for (let i = 1; i <= 2; i++) {
    await setJob(fast.page, 'job1', { notes: 'fast ' + i });
    await fast.settled();
    await expect.poll(() => slow.page.evaluate(() => findJob('job1').job.notes)).toBe('fast ' + i);
    await setJob(slow.page, 'job1', { notes: 'slow ' + i });
    await slow.settled();
    await expect.poll(() => fast.page.evaluate(() => findJob('job1').job.notes)).toBe('slow ' + i);
  }
  await expectSame(room, [slow, fast], PROJECT);
  expect(await slow.notices()).toEqual([]);
  expect(await fast.notices()).toEqual([]);
});

test('unsent changes never go out under someone else’s sign-in', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'Alice’s, unsent' });
  await push(alice.page);
  await alice.closeTab();
  // Bob signs in on the same computer.
  const bob = await room.join(browser, { username: 'bob', context: alice.context, web: true });
  await setJob(bob.page, 'job2', { notes: 'Bob’s own' });
  await bob.settled();
  await expectSame(room, [bob], PROJECT);
  expect((await storedJob('job1')).notes).toBe('');
  await bob.closeTab();
  // Alice comes back and her change goes in.
  alice.online = true;
  await alice.open();
  await expectSame(room, [alice], PROJECT);
  // Picked up once her earlier tab is really gone, which can take a moment.
  await expect.poll(async () => (await storedJob('job1')).notes, { timeout: 15000 }).toBe('Alice’s, unsent');
  expect((await storedJob('job2')).notes).toBe('Bob’s own');
});

test('signing in as someone else on an open page starts clean before anything is sent', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'Alice’s, unsent' });
  await push(alice.page);
  alice.sent = [];
  const carol = { username: 'carol', displayName: 'Carol', role: 'admin', assignedProjectId: null, exp: Date.now() + 3600000 };
  const signIn = (payload) => {
    const b64 = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem('gantt_session_token_v1', b64 + '.fakesig');
    localStorage.setItem('gantt_username_v1', payload.username);
  };
  await alice.page.evaluate(signIn, carol);
  await alice.page.addInitScript(signIn, carol);   // the test's own sign-in would win on reload
  const reloaded = alice.page.waitForEvent('load');
  alice.online = true;
  await alice.page.evaluate(() => roomSocket.reconnect());
  await reloaded;
  await alice.live();
  expect(alice.batches()).toEqual([]);
  expect((await storedJob('job1')).notes).toBe('');
});

test('new app, older server: edits are saved, and nothing shows as saved that wasn’t', async ({ browser }) => {
  await start({ olderServer: true });
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  await setJob(alice.page, 'job1', { notes: 'Alice' });
  await alice.settled();
  await setJob(bob.page, 'job2', { notes: 'Bob' });
  await bob.settled();
  await alice.page.evaluate(() => { document.getElementById('headerSubtitle').textContent = 'Shop'; saveHeader(); });
  await alice.settled();
  await expectSame(room, [alice, bob], PROJECT);
  alice.drop();
  await setJob(alice.page, 'job1', { color: '#43a047' });
  await setJob(bob.page, 'job1', { notes: 'Bob too' });
  await bob.settled();
  await alice.restore();
  await expectSame(room, [alice, bob], PROJECT);
  const project = await room.project(PROJECT);
  expect([project.jobs.job1.notes, project.jobs.job1.color, project.jobs.job2.notes, project.header.subtitle]).toEqual(['Bob too', '#43a047', 'Bob', 'Shop']);
});

test('older app, new server: its saves still go in, its old copies don’t, and the new app merges with it', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const old = await storedJob('job1');
  alice.lose = (dir, msg) => dir === 'down' && msg.type === 'delta';
  // An open tab of the older app: no versions, a timestamp from its clock.
  const answer = await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'm1-1', name: 'Test Co', header: { title: 'Test Co', subtitle: '', theme: '#3949ab' }, jobs: [Object.assign({}, old, { notes: 'From the old app', updatedAt: Date.now() + 5 })], boardCards: [], calendarEvents: [] });
  expect(answer[0].type).toBe('ack');
  await setJob(alice.page, 'job1', { color: '#43a047' });
  await alice.settled();
  alice.lose = null;
  expect(await storedJob('job1')).toMatchObject({ notes: 'From the old app', color: '#43a047' });
  // Its copy from before all that, sent late.
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'm2-1', name: 'Test Co', jobs: [Object.assign({}, old, { notes: 'Stale' })], boardCards: [], calendarEvents: [] });
  expect((await storedJob('job1')).notes).toBe('From the old app');
  await expectSame(room, [alice], PROJECT);
});

test('ordinary saves carry no project name or header', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  alice.sent = [];
  await setJob(alice.page, 'job1', { notes: 'x' });
  await alice.page.evaluate(() => saveHeader());   // the subtitle lost focus, unchanged
  await alice.settled();
  expect(alice.batches()).toHaveLength(1);
  expect(Object.keys(alice.batches()[0])).not.toEqual(expect.arrayContaining(['header']));
  expect(alice.batches()[0].name).toBeUndefined();
  expect(alice.sent.filter((m) => m.type === 'setHeader' || m.type === 'logActivity')).toEqual([]);
});

test('header and board settings changed by two people at once are merged too', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  await alice.page.evaluate(() => { BOARD_COLUMNS[0].label = 'Drafting'; saveBoardColumns(); });
  await bob.page.evaluate(() => { BOARD_COLUMNS[1].stalledAfterDays = 9; saveBoardColumns(); addBoardColumn('Install'); });
  await expectSame(room, [alice, bob], PROJECT);
  const columns = (await room.project(PROJECT)).boardColumns;
  expect(columns.map((c) => c.label)).toEqual(['Drafting', 'Cut', 'Panel', 'Deliver', 'Install']);
  expect(columns[1].stalledAfterDays).toBe(9);
});

test('a teammate’s change reaches the live data behind an open form, and isn’t pushed back out old', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => openEditCard('card-job1'));
  await expect.poll(() => alice.page.evaluate(() => isBusyEditing())).toBe(true);
  await remoteJob('job2', { notes: 'Changed behind the form' });
  await expect.poll(() => alice.page.evaluate(() => jobs.find((j) => j.id === 'job2').notes)).toBe('Changed behind the form');
  // A snapshot does the same as a delta.
  alice.lose = (dir, msg) => dir === 'down' && msg.type === 'delta';
  await remoteJob('job3', { notes: 'Seen only in the snapshot' });
  alice.lose = null;
  alice.drop();
  await alice.restore();
  expect(await alice.page.evaluate(() => jobs.find((j) => j.id === 'job3').notes)).toBe('Seen only in the snapshot');
  await setJob(alice.page, 'job1', { color: '#43a047' });
  await alice.settled();
  await expectSame(room, [alice], PROJECT);
  expect((await storedJob('job2')).notes).toBe('Changed behind the form');
  expect((await storedJob('job3')).notes).toBe('Seen only in the snapshot');
});

test('undoing a job delete brings back the job as it is now, and says so if someone else deleted it', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => { promptDeleteJob('job1'); executeDelete(); });
  await remoteJob('job1', { notes: 'Changed while it was deleted here' });
  await expect.poll(() => alice.received.filter((m) => m.type === 'delta').length).toBeGreaterThan(0);
  expect(await alice.page.evaluate(() => !!findJob('job1'))).toBe(false);
  await alice.page.locator('.undo-toast-btn').click();
  expect(await alice.page.evaluate(() => findJob('job1').job.notes)).toBe('Changed while it was deleted here');
  await expectSame(room, [alice], PROJECT);
  expect((await storedJob('job1')).notes).toBe('Changed while it was deleted here');

  await alice.page.evaluate(() => { promptDeleteJob('job2'); executeDelete(); });
  await room.send({ type: 'deleteFromMap', projectId: PROJECT, msgId: 'gone', mapKey: 'jobs', id: 'job2' });
  await expect.poll(() => alice.received.filter((m) => m.type === 'delta' && JSON.stringify(m).includes('removedIds')).length).toBeGreaterThan(0);
  await alice.page.locator('.undo-toast-btn').last().click();
  await expect(alice.page.locator('.sync-notice')).toContainText('Someone else deleted this job too');
  expect(await alice.page.evaluate(() => !!findJob('job2'))).toBe(false);
});

test('a second tab doesn’t finish a delete the first one can still undo', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  await alice.page.evaluate(() => { promptDeleteJob('job1'); executeDelete(); });
  const second = await room.join(browser, { username: 'alice', context: alice.context, web: true });
  expect(await second.page.evaluate(() => !!findJob('job1'))).toBe(false);
  await second.page.waitForTimeout(500);
  expect(await storedJob('job1')).toBeTruthy();
  await alice.page.locator('.undo-toast-btn').click();
  await alice.settled();
  expect(await alice.page.evaluate(() => !!findJob('job1'))).toBe(true);
  expect(await storedJob('job1')).toBeTruthy();
});

test('a tab closed with unsent changes hands them to a tab that is still open', async ({ browser }) => {
  await start();
  const first = await room.join(browser, { username: 'alice', web: true });
  const second = await room.join(browser, { username: 'alice', context: first.context, web: true });
  second.drop();
  await setJob(second.page, 'job1', { notes: 'From the closed tab' });
  await push(second.page);
  await second.closeTab();
  await expect.poll(async () => (await storedJob('job1')).notes, { timeout: 10000 }).toBe('From the closed tab');
  await expectSame(room, [first], PROJECT);
});

async function addProject(id, name) {
  await room.send({ type: 'upsertProjectBatch', projectId: id, msgId: 'p-' + id, create: true, name, header: { title: name }, base: { jobs: {}, boardCards: {}, calendarEvents: {} }, jobs: [], boardCards: [], calendarEvents: [] });
}

test('the repair of a card whose job never arrived stays in its own project after a switch, and is sent once someone edits that job', async ({ browser }) => {
  await start();
  await addProject('project-two', 'Second Co');
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate((id) => switchProject(id), PROJECT);
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'orphan', base: { jobs: {}, boardCards: {}, calendarEvents: {} }, jobs: [], boardCards: [{ id: 'card-x', jobId: 'job-x', phaseId: null, title: 'Lost job', color: '#1e88e5', column: 'design', customFields: {}, checklists: {}, attachments: [] }], calendarEvents: [] });
  await expect.poll(() => alice.page.evaluate(() => boardCards.some((c) => c.id === 'card-x'))).toBe(true);
  await alice.page.evaluate(() => switchProject('project-two'));
  await expect.poll(() => alice.page.evaluate((id) => projects[id].jobs.some((j) => j.id === 'job-x'), PROJECT), { timeout: 12000 }).toBe(true);
  await alice.page.waitForTimeout(600);
  // Nobody edited anything, so nothing was sent.
  expect((await room.project(PROJECT)).jobs['job-x']).toBeUndefined();
  expect(alice.batches()).toEqual([]);
  await alice.page.evaluate((id) => switchProject(id), PROJECT);
  await setJob(alice.page, 'job-x', { notes: 'Found it' });
  await expect.poll(async () => ((await room.project(PROJECT)).jobs['job-x'] || {}).notes, { timeout: 12000 }).toBe('Found it');
  expect(Object.keys((await room.project('project-two')).jobs)).toEqual([]);
});

test('the open project removed by someone else: forms close, nothing lands in the next project, and it says so', async ({ browser }) => {
  await start();
  await addProject('project-two', 'Second Co');
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate((id) => { switchProject(id); editJob('job1'); }, PROJECT);
  await alice.page.locator('#f_job').fill('Half-typed name');
  // The server refuses to remove a project with jobs in it, so it goes the one
  // way left: a backup without it is restored.
  expect((await room.send({ type: 'removeProject', projectId: PROJECT, msgId: 'rm' }))[0].type).toBe('error');
  await room.restoreBackup({ 'project-two': await room.project('project-two') });
  await expect(alice.page.locator('.sync-notice', { hasText: 'was removed' })).toContainText('The project “Test Co” was removed. You are now in “Second Co”.');
  expect(await alice.page.evaluate(() => ({ active: activeProjectId, editing: editingJobId, jobs: jobs.length }))).toEqual({ active: 'project-two', editing: null, jobs: 0 });
  await alice.page.waitForTimeout(600);
  await alice.live();
  expect(Object.keys((await room.project('project-two')).jobs)).toEqual([]);
  expect((await room.state()).projects[PROJECT]).toBeUndefined();
});

test('something this account isn’t allowed to change is put back and explained; the rest of the batch is saved', async ({ browser }) => {
  await start();
  await room.addMember('carl', ['card-job1', 'card-job2', 'card-job3']);
  const carl = await room.join(browser, { username: 'carl', role: 'commenter' });
  await carl.page.evaluate(() => { findJob('job1').job.comments.push({ id: 'cc', author: 'carl', text: 'Looks good', when: 1 }); findJob('job2').job.name = 'Not mine to rename'; saveJobs(); });
  await push(carl.page);
  await expect(carl.page.locator('.sync-notice')).toContainText('your account isn’t allowed to change the name');
  await expectSame(room, [carl], PROJECT);
  const project = await room.project(PROJECT);
  expect(project.jobs.job1.comments.map((c) => c.text)).toEqual(['Looks good']);
  expect(project.jobs.job2.name).toBe('Lake House');
});

test('a brand-new room is started from this browser, and a new project arrives whole', async ({ browser }) => {
  room = new TestRoom();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.settled();
  const id = await alice.page.evaluate(() => createProject('Cedar Homes', true));
  await alice.settled();
  const state = await room.state();
  expect(Object.keys(state.projects)).toHaveLength(2);
  expect(state.projects[id].name).toBe('Cedar Homes');
  expect(state.projects[id].boardColumns.length).toBeGreaterThan(0);
  const bob = await room.join(browser, { username: 'bob' });
  await expect.poll(() => bob.page.evaluate((p) => !!projects[p] && projects[p].name, id)).toBe('Cedar Homes');
  await expectSame(room, [alice, bob], id);
});

test('on wake the connection is checked, and replaced if it is dead', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => window.dispatchEvent(new Event('online')));   // answered: stays
  await alice.page.waitForTimeout(300);
  const before = alice.connection;
  // The socket looks open, but nothing gets through any more.
  alice.answersPings = false;
  alice.lose = () => alice.connection === before;
  await remoteJob('job1', { notes: 'While it slept' });
  await alice.page.evaluate(() => { const c = roomSocket; window.__closed = 0; c.addEventListener('close', () => window.__closed++); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => alice.page.evaluate(() => window.__closed), { timeout: 10000 }).toBe(1);
  alice.answersPings = true;
  await expect.poll(() => alice.page.evaluate(() => findJob('job1').job.notes), { timeout: 15000 }).toBe('While it slept');
  await alice.live();
  expect(alice.connection).not.toBe(before);
});

test('the offline warning counts from the first disconnect, and says how much is waiting', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.clock.install();
  const label = alice.page.locator('#syncDot .sync-pill-label');
  await alice.page.evaluate(() => handleRoomClose({ code: 1006 }));
  await expect(label).toHaveText('Reconnecting…');
  await alice.page.clock.runFor(5000);
  await alice.page.evaluate(() => handleRoomClose({ code: 1006 }));    // a retry failed
  await alice.page.clock.runFor(2000);
  await expect(label).toHaveText('Reconnecting…');
  await setJob(alice.page, 'job1', { notes: 'offline' });
  await alice.page.clock.runFor(1500);
  await expect(label).toHaveText('Offline: 1 change waiting');
});

test('a teammate’s update to a job with an unsent or unconfirmed change here is merged in, not skipped', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  // Unsent: still inside the save delay.
  await alice.page.evaluate(() => { findJob('job1').job.color = '#43a047'; });
  await remoteJob('job1', { notes: 'While unsent' });
  await expect.poll(() => alice.page.evaluate(() => findJob('job1').job.notes)).toBe('While unsent');
  expect(await alice.page.evaluate(() => findJob('job1').job.color)).toBe('#43a047');
  // Sent, but the answer hasn't come.
  alice.lose = (dir, msg) => dir === 'down' && msg.type === 'ack';
  await setJob(alice.page, 'job1', { name: 'Smith Garage 2' });
  await push(alice.page);
  await expect.poll(async () => (await storedJob('job1')).name).toBe('Smith Garage 2');
  await remoteJob('job1', { notes: 'While unconfirmed' });
  await expect.poll(() => alice.page.evaluate(() => findJob('job1').job.notes)).toBe('While unconfirmed');
  alice.lose = null;
  alice.drop();
  await alice.restore();
  await expectSame(room, [alice], PROJECT);
  expect(await storedJob('job1')).toMatchObject({ name: 'Smith Garage 2', notes: 'While unconfirmed', color: '#43a047' });
  expect(await alice.notices()).toEqual([]);
});

test('tidying up old data on load never beats a teammate’s change', async ({ browser }) => {
  await start();
  // Old palette colors and a task without its board's id: rewritten by the app on load.
  const columns = (await room.project(PROJECT)).boardColumns.map((c) => Object.assign(c, { color: '#1e88e5' }));
  await room.send({ type: 'setBoardColumns', projectId: PROJECT, msgId: 'old-colors', value: columns, baseFieldRevision: 1 });
  const old = (await storedJob('job1')).tasks.map((t) => { const { columnId, ...rest } = t; return Object.assign(rest, { color: '#1e88e5' }); });
  await remoteJob('job1', { tasks: old });
  await room.addMember('alice', ['card-job1']);
  const alice = await room.join(browser, { username: 'alice', role: 'viewer' });   // can't send: stays tidied up here only
  const bob = await room.join(browser, { username: 'bob' });
  for (const c of [alice, bob]) expect(await c.page.evaluate(() => findJob('job1').job.tasks[0].columnId)).toBe('design');
  const tasks = (await storedJob('job1')).tasks.map((t) => Object.assign({}, t, t.name === 'Cut' ? { start: '2035-03-20', finish: '2035-03-22', color: '#ff0000' } : {}));
  await remoteJob('job1', { tasks, name: 'Renamed by a teammate' });
  for (const c of [alice, bob]) {
    await expect.poll(() => c.page.evaluate(() => { const j = findJob('job1').job; return [j.name, j.tasks[1].start, j.tasks.length].join(); })).toBe('Renamed by a teammate,2035-03-20,4');
    expect(await c.notices()).toEqual([]);
  }
  await bob.settled();
  const stored = await storedJob('job1');
  expect([stored.name, stored.tasks.length, stored.tasks[1].start]).toEqual(['Renamed by a teammate', 4, '2035-03-20']);
  expect(alice.batches()).toEqual([]);
});

// ===== A full snapshot behind an open form; restoring a backup =====
const dueOnly = async (client, value) => { await client.page.locator('#c_due').fill(value); await client.page.evaluate(() => closeCardModal()); };
const cut = (job) => job.tasks.find((t) => t.columnId === 'cut');
async function remoteCard(id, fields) {
  const card = (await room.project(PROJECT)).boardCards[id];
  return room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'c' + Math.random(), base: { jobs: {}, boardCards: { [id]: card.updatedAt }, calendarEvents: {} }, jobs: [], boardCards: [Object.assign(card, fields)], calendarEvents: [] });
}

test('card window open through a reconnect: changing the due date sends the due date, not the old P.O. or another job’s old dates', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await alice.page.evaluate(() => openEditCard('card-job1'));
  alice.drop();
  await remoteCard('card-job1', { customFields: { poNumber: '9999' } });
  const job2 = await storedJob('job2');
  Object.assign(cut(job2), { start: '2035-06-01', finish: '2035-06-05' });
  await remoteJob('job2', { tasks: job2.tasks });
  await alice.restore();
  alice.sent = [];
  await dueOnly(alice, '2035-09-09');
  await alice.settled();
  await expectSame(room, [alice], PROJECT);
  const p = await room.project(PROJECT);
  expect(p.boardCards['card-job1']).toMatchObject({ due: '2035-09-09', customFields: { poNumber: '9999' } });
  expect(cut(p.jobs.job2)).toMatchObject({ start: '2035-06-01', finish: '2035-06-05' });
  expect(alice.batches().flatMap((b) => b.jobs.concat(b.boardCards).map((i) => i.id))).toEqual(['card-job1']);
});

test('a backup restored while a card window is open: nothing from before it is pushed back', async ({ browser }) => {
  await start();
  const backup = (await room.state()).projects;
  const alice = await room.join(browser, { username: 'alice' });
  await setJob(alice.page, 'job2', { notes: 'Wrecked' });
  await alice.settled();
  await remoteCard('card-job1', { customFields: { poNumber: 'WRONG' } });
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'add', base: { jobs: { late: null }, boardCards: {}, calendarEvents: {} }, jobs: [Object.assign(await storedJob('job3'), { id: 'late', name: 'Added after the backup' })], boardCards: [], calendarEvents: [] });
  await expect.poll(() => alice.page.evaluate(() => jobs.length)).toBe(4);
  await alice.page.evaluate(() => openEditCard('card-job1'));
  await room.restoreBackup(backup);
  await expect.poll(() => alice.page.evaluate(() => [jobs.length, findJob('job2').job.notes, JSON.stringify(boardCards.find((c) => c.id === 'card-job1').customFields)])).toEqual([3, '', '{}']);
  await dueOnly(alice, '2035-09-09');
  await alice.settled();
  await expectSame(room, [alice], PROJECT);
  const p = await room.project(PROJECT);
  expect(Object.keys(p.jobs)).toEqual(['job1', 'job2', 'job3']);
  expect(p.jobs.job2.notes).toBe('');
  expect(p.boardCards['card-job1']).toMatchObject({ due: '2035-09-09', customFields: {} });
  expect(await alice.notices()).toEqual([]);
});

test('changes made offline before a backup was restored are set aside and listed; new jobs and later changes go in', async ({ browser }) => {
  await start();
  const backup = (await room.state()).projects;
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob', web: true });
  await setJob(alice.page, 'job3', { notes: 'Saved, then undone by the restore' });
  await expectSame(room, [alice, bob], PROJECT);
  // Alice keeps her tab open offline; Bob closes his.
  alice.drop(); bob.drop();
  await setJob(alice.page, 'job1', { notes: 'Alice, before the restore' });
  await alice.page.evaluate(() => {
    const mine = JSON.parse(JSON.stringify(findJob('job3').job));
    mine.id = 'alice-new'; mine.name = 'New from Alice'; mine.tasks.forEach((t) => { t.id = 'n-' + t.id; });
    jobs.push(mine); saveJobs();
    deleteCardFromShared(activeProjectId, 'card-job2');
  });
  await push(alice.page);
  await setJob(bob.page, 'job2', { notes: 'Bob, before the restore' });
  await push(bob.page);
  await bob.closeTab();
  await room.restoreBackup(backup);
  await alice.restore();
  bob.online = true;
  await bob.open();
  await expectSame(room, [alice, bob], PROJECT);
  const p = await room.project(PROJECT);
  expect(['job1', 'job2', 'job3'].map((id) => p.jobs[id].notes)).toEqual(['', '', '']);
  expect(p.jobs['alice-new'].name).toBe('New from Alice');
  expect(p.boardCards['card-job2']).toBeTruthy();
  await expect(alice.page.locator('.sync-notice')).toContainText('A backup was restored.');
  await expect(alice.page.locator('.sync-notice')).toContainText('“Smith Garage” (notes)');
  // Once his earlier tab is really gone, which can take a few seconds on a busy computer.
  await expect(bob.page.locator('.sync-notice')).toContainText('“Lake House” (notes)', { timeout: 20000 });
  // Afterwards everything works as usual, also after a reload.
  await setJob(alice.page, 'job1', { notes: 'After' });
  await alice.settled();
  await alice.page.reload();
  await alice.live();
  await expectSame(room, [alice, bob], PROJECT);
  expect((await storedJob('job1')).notes).toBe('After');
  expect(await alice.notices()).toEqual([]);
});

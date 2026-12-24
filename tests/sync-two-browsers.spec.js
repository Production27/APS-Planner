const { test, expect } = require('@playwright/test');
const { seededRoom, expectSame, PROJECT } = require('./sync-server');

// Several people editing at once, end to end: each browser runs the real
// app, joined through the real server code (tests/sync-server.js). Every
// test checks what the server stored, that all browsers show the same, and
// that anyone whose change didn't go in is told.

let room = null;
async function start(opts) { room = await seededRoom(opts); return room; }
test.afterEach(async () => { if (room) await room.close(); room = null; });

const setTask = (page, jobId, columnId, fields) => page.evaluate(([j, c, f]) => {
  Object.assign(findJob(j).job.tasks.find((t) => t.columnId === c), f); saveJobs();
}, [jobId, columnId, fields]);
const task = (job, columnId) => job.tasks.find((t) => t.columnId === columnId);
const setJob = (page, jobId, fields) => page.evaluate(([j, f]) => { Object.assign(findJob(j).job, f); saveJobs(); }, [jobId, fields]);
const push = (page) => page.evaluate(() => flushPendingRoomPush());
async function storedJob(id) { return (await room.project(PROJECT)).jobs[id]; }

test('1. Design and Cut dates of the same job, moved by two people at the same moment, both survive', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  // Neither sees the other's save until both have been sent.
  await setTask(alice.page, 'job1', 'design', { start: '2035-03-10', finish: '2035-03-12' });
  await setTask(bob.page, 'job1', 'cut', { start: '2035-03-20', finish: '2035-03-22' });
  await Promise.all([push(alice.page), push(bob.page)]);
  await expectSame(room, [alice, bob], PROJECT);
  const job = await storedJob('job1');
  expect([task(job, 'design').start, task(job, 'design').finish]).toEqual(['2035-03-10', '2035-03-12']);
  expect([task(job, 'cut').start, task(job, 'cut').finish]).toEqual(['2035-03-20', '2035-03-22']);
  expect(await alice.notices()).toEqual([]);
  expect(await bob.notices()).toEqual([]);
  await bob.page.reload();
  await bob.live();
  await expectSame(room, [alice, bob], PROJECT);
});

test('the same field changed by both: the first save stays, and the other person is told what they had', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  bob.lose = (dir, msg) => dir === 'down' && msg.type === 'delta';   // Bob hasn't seen it yet
  await setTask(alice.page, 'job1', 'design', { start: '2035-03-10', finish: '2035-03-12' });
  await alice.settled();
  await setTask(bob.page, 'job1', 'design', { start: '2035-03-15', finish: '2035-03-16', notes: 'Bob was here' });
  await bob.settled();
  bob.lose = null;
  await expect(bob.page.locator('.sync-notice')).toContainText('“Smith Garage”: someone else changed the Design dates');
  await expect(bob.page.locator('.sync-notice')).toContainText('Yours was Mar 15 to Mar 16.');
  expect(await alice.notices()).toEqual([]);
  await expectSame(room, [alice, bob], PROJECT);
  const design = task(await storedJob('job1'), 'design');
  expect([design.start, design.finish, design.notes]).toEqual(['2035-03-10', '2035-03-12', 'Bob was here']);
});

test('2. an out-of-date job in a batch is answered for itself, and nothing the server refused shows as saved', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'other', base: { jobs: { job1: (await storedJob('job1')).updatedAt }, boardCards: {}, calendarEvents: {} }, jobs: [Object.assign(await storedJob('job1'), { notes: 'From elsewhere' })], boardCards: [], calendarEvents: [] });
  await expect.poll(() => alice.page.evaluate(() => findJob('job1').job.notes)).toBe('From elsewhere');
  alice.lose = (dir, msg) => dir === 'down' && msg.type === 'delta';
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'other2', base: { jobs: { job1: (await storedJob('job1')).updatedAt }, boardCards: {}, calendarEvents: {} }, jobs: [Object.assign(await storedJob('job1'), { notes: 'Changed again' })], boardCards: [], calendarEvents: [] });
  await alice.page.evaluate(() => { findJob('job1').job.color = '#43a047'; findJob('job2').job.color = '#43a047'; saveJobs(); });
  await push(alice.page);
  await expect.poll(() => alice.received.filter((m) => m.type === 'ack' && m.items && m.items.some((i) => i.status === 'conflict')).length).toBe(1);
  const ack = alice.received.find((m) => m.type === 'ack' && m.items && m.items.some((i) => i.status === 'conflict'));
  expect(ack.items.filter((i) => i.kind === 'jobs').map((i) => [i.id, i.status])).toEqual([['job1', 'conflict'], ['job2', 'saved']]);
  alice.lose = null;
  await expectSame(room, [alice], PROJECT);
  const job = await storedJob('job1');
  expect([job.notes, job.color]).toEqual(['Changed again', '#43a047']);
});

test('3. offline work on one job and a teammate’s work on another end up on every screen', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'Alice, offline' });
  await push(alice.page);
  await setJob(bob.page, 'job2', { notes: 'Bob, meanwhile' });
  await bob.settled();
  expect((await storedJob('job1')).notes).toBe('');
  await alice.restore();
  await expectSame(room, [alice, bob], PROJECT);
  expect((await storedJob('job1')).notes).toBe('Alice, offline');
  expect((await storedJob('job2')).notes).toBe('Bob, meanwhile');
  expect(await alice.page.evaluate(() => findJob('job2').job.notes)).toBe('Bob, meanwhile');
  await alice.page.reload();
  await alice.live();
  await expectSame(room, [alice, bob], PROJECT);
});

test('4. an edit made on an old cached copy sends only that job', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  await alice.page.waitForTimeout(600);   // the local copy is written after a moment
  await alice.closeTab();
  const card2 = (await room.project(PROJECT)).boardCards['card-job2'];
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'x1', base: { jobs: { job2: (await storedJob('job2')).updatedAt }, boardCards: { 'card-job2': card2.updatedAt }, calendarEvents: {} }, jobs: [Object.assign(await storedJob('job2'), { name: 'Lake House, phase 2' })], boardCards: [Object.assign(card2, { title: 'Lake House, phase 2' })], calendarEvents: [] });
  alice.online = false;
  alice.sent = [];
  await alice.open({ waitForLive: false });
  await expect.poll(() => alice.page.evaluate(() => typeof findJob === 'function' && !!findJob('job1'))).toBe(true);
  await setJob(alice.page, 'job1', { notes: 'Edited before connecting' });
  await push(alice.page);
  await alice.restore();
  await expectSame(room, [alice], PROJECT);
  expect(alice.batches().flatMap((b) => b.jobs.map((j) => j.id))).toEqual(['job1']);
  expect((await storedJob('job2')).name).toBe('Lake House, phase 2');
  expect((await storedJob('job1')).notes).toBe('Edited before connecting');
});

test('5. when the server can’t save, the screen says so, the edit stays, and it goes in once saving works', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  room.storageFails = true;
  await setJob(alice.page, 'job1', { notes: 'Keep me' });
  await push(alice.page);
  await expect(alice.page.locator('#syncDot .sync-pill-label')).toHaveText('Not saved');
  expect(await alice.page.evaluate(() => findJob('job1').job.notes)).toBe('Keep me');
  expect((await storedJob('job1')).notes).toBe('');
  room.storageFails = false;
  await expect(alice.page.locator('#syncDot .sync-pill-label')).toHaveText('Live', { timeout: 15000 });
  await expectSame(room, [alice], PROJECT);
  expect((await storedJob('job1')).notes).toBe('Keep me');
});

test('6. a change made offline survives closing the tab', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice', web: true });
  const bob = await room.join(browser, { username: 'bob' });
  alice.drop();
  await setTask(alice.page, 'job1', 'design', { notes: 'Written on the train' });
  await push(alice.page);
  await alice.closeTab();
  await setTask(bob.page, 'job1', 'cut', { notes: 'Bob, meanwhile' });
  await bob.settled();
  alice.online = true;
  await alice.open();
  await expectSame(room, [alice, bob], PROJECT);
  const job = await storedJob('job1');
  expect([task(job, 'design').notes, task(job, 'cut').notes]).toEqual(['Written on the train', 'Bob, meanwhile']);
  // Nothing is left behind on the device once it's in.
  expect(await alice.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aps-planner:unsent:')))).toEqual([]);
});

test('7. a teammate’s change to the same job during a Gantt drag doesn’t undo the drag', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  // Drives the drag's own functions, as the drag tests in teamsync.spec.js do.
  await alice.page.evaluate(() => {
    switchTab('gantt');
    startBarMove({ clientX: 0 }, 'job1', 'job1-design', document.createElement('div'));
  });
  await setTask(bob.page, 'job1', 'panel', { notes: 'During the drag' });
  await setTask(bob.page, 'job1', 'design', { notes: 'On the dragged task' });
  await bob.settled();
  await expect.poll(() => alice.page.evaluate(() => findJob('job1').job.tasks.map((t) => t.notes).join())).toBe('On the dragged task,,During the drag,');
  await alice.page.evaluate(() => { barMoveState.deltaDays = 3; barMoveState.moved = true; onBarMoveEnd({}); });
  await alice.page.waitForTimeout(100);
  await alice.settled();
  await expectSame(room, [alice, bob], PROJECT);
  const after = await storedJob('job1');
  expect([task(after, 'design').start, task(after, 'design').notes, task(after, 'panel').notes]).toEqual(['2035-03-04', 'On the dragged task', 'During the drag']);
});

test('8. an answer lost after the server saved it causes no duplicates', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  alice.lose = (dir) => dir === 'down';
  await setJob(alice.page, 'job1', { notes: 'Saved, but never heard back' });
  await alice.page.evaluate(() => { logActivity('did one thing'); deleteCalendarEventFromShared(activeProjectId, 'ev1'); calendarEvents = calendarEvents.filter((e) => e.id !== 'ev1'); saveCalendarEvents(); });
  await push(alice.page);
  await expect.poll(async () => (await storedJob('job1')).notes).toBe('Saved, but never heard back');
  // A newer edit to the same field while cut off isn't a clash with our own earlier one.
  alice.drop();
  await setJob(alice.page, 'job1', { notes: 'And then changed again' });
  await push(alice.page);
  alice.lose = null;
  await alice.restore();
  await expectSame(room, [alice, bob], PROJECT);
  const project = await room.project(PROJECT);
  expect(project.jobs.job1.notes).toBe('And then changed again');
  expect(project.activityLog.filter((e) => e.what === 'did one thing')).toHaveLength(1);
  expect(project.calendarEvents.ev1).toBeUndefined();
  expect(await alice.notices()).toEqual([]);
});

test('9. undoing a board deletion keeps what a teammate did in the meantime', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  await setTask(alice.page, 'job2', 'panel', { notes: 'Panel note' });
  await alice.settled();
  await alice.page.evaluate(() => { switchTab('board'); deleteBoardColumn('panel'); });
  await alice.settled();
  await expect.poll(() => bob.page.evaluate(() => BOARD_COLUMNS.map((c) => c.id).join())).toBe('design,cut,deliver');
  await setTask(bob.page, 'job1', 'cut', { start: '2035-03-24', finish: '2035-03-25' });
  await bob.page.evaluate(() => { BOARD_COLUMNS.find((c) => c.id === 'cut').label = 'Saw'; saveBoardColumns(); });
  await bob.settled();
  await expect.poll(() => alice.page.evaluate(() => BOARD_COLUMNS[1].label)).toBe('Saw');
  await alice.page.locator('.undo-toast-btn').click();
  await alice.settled();
  await expectSame(room, [alice, bob], PROJECT);
  const project = await room.project(PROJECT);
  expect(project.boardColumns.map((c) => c.label)).toEqual(['Design', 'Saw', 'Panel', 'Deliver']);
  expect(task(project.jobs.job1, 'cut').start).toBe('2035-03-24');
  expect(task(project.jobs.job1, 'panel').start).toBe('2035-03-05');
  expect(task(project.jobs.job2, 'panel').notes).toBe('Panel note');
  expect(JSON.stringify(project.jobs)).not.toContain('Legacy tasks');
});

test('comments, checklist ticks and card fields added by two people at once are all kept', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  const edit = (page, who) => page.evaluate((w) => {
    findJob('job1').job.comments.push({ id: 'c-' + w, author: w, text: 'from ' + w, when: 1 });
    const card = boardCards.find((c) => c.id === 'card-job1');
    card.checklists.design.find((i) => i.id === (w === 'alice' ? 'chk-1' : 'chk-2')).done = true;
    card.customFields[w === 'alice' ? 'poNumber' : 'location'] = w;
    saveJobs(); saveBoardCards();
  }, who);
  await Promise.all([edit(alice.page, 'alice'), edit(bob.page, 'bob')]);
  await Promise.all([push(alice.page), push(bob.page)]);
  await expectSame(room, [alice, bob], PROJECT);
  const project = await room.project(PROJECT);
  expect(project.jobs.job1.comments.map((c) => c.text).sort()).toEqual(['from alice', 'from bob']);
  const card = project.boardCards['card-job1'];
  expect(card.checklists.design.map((i) => i.done)).toEqual([true, true]);
  expect(card.customFields).toMatchObject({ poNumber: 'alice', location: 'bob' });
});

test('one person splits a job into phases while another moves its dates: both are kept', async ({ browser }) => {
  await start();
  const alice = await room.join(browser, { username: 'alice' });
  const bob = await room.join(browser, { username: 'bob' });
  bob.drop();
  await alice.page.evaluate(() => { const j = findJob('job1').job; splitJobIntoPhases(j); j.phases[0].name = 'First floor'; addJobPhase(j); saveJobs(); saveBoardCards(); });
  await alice.settled();
  await setTask(bob.page, 'job1', 'cut', { start: '2035-03-20', finish: '2035-03-22' });
  await bob.restore();
  await expectSame(room, [alice, bob], PROJECT);
  const job = await storedJob('job1');
  expect(job.phases).toHaveLength(2);
  expect(job.phases[0].tasks.find((t) => t.columnId === 'cut').start).toBe('2035-03-20');
  expect(await bob.notices()).toEqual([]);
});

// 10. (Claude's card edit against a teammate's checklist tick) is checked
// against the connector itself in worker/src/mcp-connector.test.mjs.

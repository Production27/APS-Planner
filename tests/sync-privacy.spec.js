const { test, expect } = require('@playwright/test');
const { seededRoom, expectSame, PROJECT } = require('./sync-server');

// An editor who is only on some of the jobs, next to an admin who has all of
// them: what the editor's browser is sent, and that working with half of a
// project never damages the other half. Real app + real server code
// (tests/sync-server.js); the rules are in worker/src/visibility.ts.

let room = null;
test.afterEach(async () => { if (room) await room.close(); room = null; });
const push = (page) => page.evaluate(() => flushPendingRoomPush());
const stored = () => room.project(PROJECT);
const has = (c) => c.page.evaluate(() => ({ jobs: jobs.map((j) => j.id).sort().join(), cards: boardCards.map((x) => x.id).sort().join(), events: calendarEvents.map((e) => e.id).sort().join() }));
const wrote = (c) => c.sent.filter((m) => m.type !== 'setPresence').map((m) => m.type);
const setMembers = (c, cardId, members) => c.page.evaluate(([id, m]) => { const card = boardCards.find((x) => x.id === id); card.customFields = Object.assign({}, card.customFields, { members: m }); saveBoardCards(); flushPendingRoomPush(); }, [cardId, members]);
// ed is on Smith Garage and Barn, not on Lake House, and boss has a private event.
async function start() {
  room = await seededRoom();
  await room.addMember('ed', ['card-job1', 'card-job3']);
  await room.send({
    type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'setup', jobs: [], boardCards: [],
    calendarEvents: [{ id: 'priv', title: 'Salary talk', start: '2035-03-06', time: '', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'private', visibleMembers: [], createdBy: 'boss' }],
    base: { jobs: {}, boardCards: {}, calendarEvents: { priv: null } },
  });
}
const SECRET = /Lake House|job2|Salary talk/;

test('an editor who is not on a job never receives it, gets it when added, and drops it quietly when taken off', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ed = await room.join(browser, { username: 'ed', role: 'editor' });
  expect(await has(ed)).toEqual({ jobs: 'job1,job3', cards: 'card-job1,card-job3', events: 'ev1' });
  // Work on it, and on the private event, reaches ed's browser in no form.
  await boss.page.evaluate(() => { findJob('job2').job.notes = 'Lake House notes'; saveJobs(); calendarEvents.find((e) => e.id === 'priv').title = 'Salary talk 2'; saveCalendarEvents(); logActivity('updated calendar event "Salary talk 2"', 'priv'); });
  await boss.settled();
  await ed.page.waitForTimeout(300);
  expect(JSON.stringify(ed.received)).not.toMatch(SECRET);

  await setMembers(boss, 'card-job2', ['ed']);
  await expect.poll(() => has(ed)).toEqual({ jobs: 'job1,job2,job3', cards: 'card-job1,card-job2,card-job3', events: 'ev1' });
  expect(await ed.page.evaluate(() => jobs.map((j) => j.name + ' ' + j.notes))).toEqual(['Smith Garage ', 'Lake House Lake House notes', 'Barn ']);
  await expectSame(room, [boss], PROJECT);

  await setMembers(boss, 'card-job2', []);
  await expect.poll(() => has(ed)).toEqual({ jobs: 'job1,job3', cards: 'card-job1,card-job3', events: 'ev1' });
  // ed keeps working; nothing about Lake House comes back from there.
  await ed.page.evaluate(() => { findJob('job1').job.notes = 'From ed'; saveJobs(); });
  await ed.settled();
  await ed.page.reload();
  await ed.live();
  await ed.settled();
  expect(JSON.stringify(ed.sent)).not.toMatch(SECRET);
  expect(await ed.notices()).toEqual([]);
  const p = await stored();
  expect([p.jobs.job2.notes, p.jobs.job1.notes, Object.keys(p.boardCards).length, Object.keys(p.deletedIds)]).toEqual(['Lake House notes', 'From ed', 3, []]);
  await expectSame(room, [boss], PROJECT);
});

test('losing a job while a change to it is unsent: it goes, the person is told, and the job is unharmed', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ed = await room.join(browser, { username: 'ed', role: 'editor' });
  ed.drop();
  await ed.page.evaluate(() => { findJob('job1').job.notes = 'Too late'; saveJobs(); });
  await push(ed.page);
  await setMembers(boss, 'card-job1', []);
  await boss.settled();
  await ed.restore();
  await expect.poll(() => has(ed)).toEqual({ jobs: 'job3', cards: 'card-job3', events: 'ev1' });
  await expect(ed.page.locator('.sync-notice')).toContainText('“Smith Garage” isn’t shared with you any more, so your last change to it was not saved.');
  await ed.settled();
  const p = await stored();
  expect([p.jobs.job1.name, p.jobs.job1.notes, p.deletedIds]).toEqual(['Smith Garage', '', {}]);
  await expectSame(room, [boss], PROJECT);
});

test('an editor with part of the jobs can look around, rearrange and work without touching the rest', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ed = await room.join(browser, { username: 'ed', role: 'editor' });
  for (const tab of ['board', 'calendar', 'checklist', 'gantt', 'home']) { await ed.page.evaluate((t) => switchTab(t), tab); await ed.page.waitForTimeout(200); }
  expect(wrote(ed)).toEqual([]);
  // Barn above Smith Garage: they trade places, Lake House keeps its own.
  await ed.page.evaluate(() => { jobs.reverse(); saveJobs(); });
  await ed.settled();
  const p = await stored();
  expect(Object.values(p.jobs).sort((a, b) => a.order - b.order).map((j) => j.name + ' ' + j.order)).toEqual(['Barn 0', 'Lake House 1', 'Smith Garage 2']);
  await expect.poll(() => boss.page.evaluate(() => jobs.map((j) => j.name))).toEqual(['Barn', 'Lake House', 'Smith Garage']);
  expect([Object.keys(p.jobs).length, Object.keys(p.boardCards).length, Object.keys(p.calendarEvents).length, p.deletedIds]).toEqual([3, 3, 2, {}]);
  await expectSame(room, [boss], PROJECT);
});

test('what an older visit left in this browser goes quietly once the server no longer sends it', async ({ browser }) => {
  await start();
  const ed = await room.join(browser, { username: 'ed', role: 'projectAdmin', web: true });
  expect((await has(ed)).jobs).toBe('job1,job2,job3');
  await ed.settled();
  await ed.closeTab();
  ed.role = 'editor';
  await ed.open();
  await expect.poll(() => has(ed)).toEqual({ jobs: 'job1,job3', cards: 'card-job1,card-job3', events: 'ev1' });
  await ed.settled();
  expect(await ed.notices()).toEqual([]);
  // The browser's copy is written a quarter of a second after a change.
  await expect.poll(() => ed.page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)))).not.toMatch(SECRET);
  const p = await stored();
  expect([Object.keys(p.jobs).length, Object.keys(p.calendarEvents).length, p.deletedIds]).toEqual([3, 2, {}]);
});

test('an event the maker turns private goes from the other browsers and stays with the maker', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ann = await room.join(browser, { username: 'ann' });
  expect((await has(ann)).events).toBe('ev1');
  await boss.page.evaluate(() => { calendarEvents.push({ id: 'mine', title: 'Dentist', start: '2035-03-07', time: '', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'all', visibleMembers: [], createdBy: 'boss' }); saveCalendarEvents(); flushPendingRoomPush(); });
  await expect.poll(async () => (await has(ann)).events).toBe('ev1,mine');
  await boss.page.evaluate(() => { calendarEvents.find((e) => e.id === 'mine').visibility = 'private'; saveCalendarEvents(); flushPendingRoomPush(); });
  await expect.poll(async () => (await has(ann)).events).toBe('ev1');
  await boss.settled();
  expect((await has(boss)).events).toBe('ev1,mine,priv');
  expect([wrote(ann), await ann.notices(), (await stored()).deletedIds]).toEqual([[], [], {}]);
});

test('an admin can still view the app as a teammate', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const seen = () => boss.page.evaluate(() => ({ jobs: getVisibleJobs().map((j) => j.id).join(), events: calendarEvents.filter(isCalendarEventVisibleToMe).map((e) => e.id).sort().join() }));
  expect(await seen()).toEqual({ jobs: 'job1,job2,job3', events: 'ev1,priv' });
  await boss.page.evaluate(() => { viewAsUsername = 'ed'; viewAsRole = 'editor'; renderAll(); });
  expect(await seen()).toEqual({ jobs: 'job1,job3', events: 'ev1' });
  await boss.page.evaluate(() => { viewAsUsername = viewAsRole = null; renderAll(); });
  expect(await seen()).toEqual({ jobs: 'job1,job2,job3', events: 'ev1,priv' });
  expect(wrote(boss)).toEqual([]);
});

// ── Review fixes ──

test('an event renamed and made private in one save never sends its new title to anyone who may not see it', async ({ browser }) => {
  await start();
  await room.send({ type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'ev', jobs: [], boardCards: [], calendarEvents: [{ id: 'meet', title: 'Meeting', start: '2035-03-08', time: '', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'all', visibleMembers: [], createdBy: 'boss' }], base: { jobs: {}, boardCards: {}, calendarEvents: { meet: null } } });
  const boss = await room.join(browser, { username: 'boss' });
  const ann = await room.join(browser, { username: 'ann' });
  await boss.page.evaluate(() => {
    openEditCalendarEvent('meet');
    document.getElementById('ce_title').value = 'Interview elsewhere';
    document.getElementById('ce_visibility').value = 'private';
    saveCalendarEventFromModal();
  });
  await boss.settled();
  await expect.poll(async () => (await has(ann)).events).toBe('ev1');
  expect(JSON.stringify(ann.received)).not.toContain('Interview');
  await expect.poll(() => ann.page.evaluate(() => projects[activeProjectId].activityLog.map((e) => e.what))).toEqual(['updated a personal calendar event']);
  expect(JSON.stringify(boss.sent.filter((m) => m.type === 'logActivity'))).not.toContain('Interview');
  // One that everybody sees is still named.
  await boss.page.evaluate(() => { openEditCalendarEvent('ev1'); document.getElementById('ce_title').value = 'Safety talk'; saveCalendarEventFromModal(); });
  await expect.poll(() => ann.page.evaluate(() => projects[activeProjectId].activityLog.map((e) => e.what))).toContain('updated calendar event "Safety talk"');
});

test('taken off a job with unsent card changes, or while typing in its form: one notice for the job', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ed = await room.join(browser, { username: 'ed', role: 'editor' });
  const lost = (name) => '“' + name + '” isn’t shared with you any more, so your last change to it was not saved.';
  ed.drop();
  await ed.page.evaluate(() => { const c = boardCards.find((x) => x.id === 'card-job1'); c.due = '2035-04-01'; c.customFields = Object.assign({}, c.customFields, { location: 'Barn road' }); saveBoardCards(); });
  await setMembers(boss, 'card-job1', []);
  await boss.settled();
  await ed.restore();
  await expect.poll(async () => (await has(ed)).jobs).toBe('job3');
  await expect.poll(() => ed.notices()).toEqual([lost('Smith Garage')]);

  // Barn's form is open with something typed that hasn't been saved.
  await ed.page.evaluate(() => { document.querySelectorAll('.sync-notice').forEach((n) => n.remove()); editJob('job3'); });
  await ed.page.evaluate(() => { const el = document.getElementById('f_job'); el.focus(); el.value = 'Barn 2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await boss.page.evaluate(() => { boardCards.find((x) => x.id === 'card-job3').customFields = { members: [] }; saveBoardCards(); flushPendingRoomPush(); });
  await expect.poll(async () => (await has(ed)).jobs).toBe('');
  await expect.poll(() => ed.notices()).toEqual([lost('Barn')]);
  await expect(ed.page.locator('#jobForm')).toBeHidden();
  await ed.page.waitForTimeout(700);   // past the form's own save delay
  expect(await has(ed)).toEqual({ jobs: '', cards: '', events: 'ev1' });
  expect(await ed.notices()).toHaveLength(1);
  const p = await stored();
  expect([p.jobs.job3.name, p.boardCards['card-job1'].due, p.deletedIds]).toEqual(['Barn', '', {}]);
});

test('an event open in the calendar window that stops being shared: the window closes, nothing is deleted, and it can come back', async ({ browser }) => {
  await start();
  const boss = await room.join(browser, { username: 'boss' });
  const ann = await room.join(browser, { username: 'ann' });
  const share = (visibility) => boss.page.evaluate((v) => { const e = calendarEvents.find((x) => x.id === 'priv'); e.visibility = v; saveCalendarEvents(); flushPendingRoomPush(); }, visibility);
  await share('all');
  await expect.poll(async () => (await has(ann)).events).toBe('ev1,priv');
  await ann.page.evaluate(() => { openEditCalendarEvent('priv'); document.getElementById('ce_title').value = 'Changed by Ann'; });
  await share('private');
  await expect.poll(async () => (await has(ann)).events).toBe('ev1');
  await ann.page.evaluate(() => deleteCalendarEventFromModal());
  await expect(ann.page.locator('#calendarEventModal')).not.toHaveClass(/show/);
  expect(await ann.notices()).toEqual(['“Salary talk” isn’t shared with you any more, so it was closed.']);
  expect(await ann.page.evaluate(() => Object.keys(projects[activeProjectId].deletedIds || {}))).toEqual([]);
  expect(wrote(ann)).toEqual([]);
  await share('all');
  await expect.poll(async () => (await has(ann)).events).toBe('ev1,priv');
  expect((await stored()).calendarEvents.priv.title).toBe('Salary talk');
});

test('signed in with capitals: your jobs, and the private events you made under that spelling, stay yours', async ({ browser }) => {
  await start();
  await room.send({
    type: 'upsertProjectBatch', projectId: PROJECT, msgId: 'setup2', jobs: [], boardCards: [],
    calendarEvents: [{ id: 'mine', title: 'Dentist', start: '2035-03-07', time: '', duration: 1, repeat: 'none', color: '#7e57c2', exceptions: {}, visibility: 'private', visibleMembers: [], createdBy: 'Ed' }],
    base: { jobs: {}, boardCards: {}, calendarEvents: { mine: null } },
  });
  const ed = await room.join(browser, { username: 'ed', role: 'editor', web: true });
  await ed.page.evaluate(() => localStorage.setItem('gantt_username_v1', 'Ed'));
  expect(await has(ed)).toEqual({ jobs: 'job1,job3', cards: 'card-job1,card-job3', events: 'ev1,mine' });
  expect(await ed.page.evaluate(() => [getVisibleJobs().length, calendarEvents.filter((e) => isCalendarEventVisibleToMe(e)).map((e) => e.id).sort().join()])).toEqual([2, 'ev1,mine']);
});

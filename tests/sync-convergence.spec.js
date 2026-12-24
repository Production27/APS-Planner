const { test, expect } = require('@playwright/test');
const { seededRoom, expectSame, PROJECT } = require('./sync-server');

// Three people doing random things at once, with connections dropping,
// answers getting lost, the server failing to save now and then, and tabs
// being closed and reopened. Afterwards:
//   - every browser and the server have exactly the same project
//   - everything added is there once, everything deleted is gone
//   - a field only one person edits has their last value
//   - a field they all edit has a value one of them typed
// The seed is fixed, so a failure repeats. SYNC_SEED tries another one.
const SEED = Number(process.env.SYNC_SEED) || 20261223;
const STEPS = 70;

function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('random edits, drops and reconnects: nobody’s work disappears and everyone ends up the same', async ({ browser }) => {
  test.setTimeout(150000);
  const rnd = random(SEED);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const room = await seededRoom();
  const clients = [];
  for (const username of ['ann', 'ben', 'cat']) clients.push(await room.join(browser, { username, web: true }));
  const columns = ['design', 'cut', 'panel'];     // each person's own task notes
  const own = {}, comments = new Set(), events = new Map(), shared = new Set(['']), log = new Set();
  let n = 0;

  for (let step = 0; step < STEPS; step++) {
    const i = Math.floor(rnd() * clients.length);
    const c = clients[i];
    const jobId = pick(['job1', 'job2', 'job3']);
    const value = c.username + '-' + (++n);
    const roll = rnd();
    if (roll < 0.25) {
      own[jobId + '/' + columns[i]] = value;
      await c.page.evaluate(([j, col, v]) => { findJob(j).job.tasks.find((t) => t.columnId === col).notes = v; saveJobs(); }, [jobId, columns[i], value]);
    } else if (roll < 0.45) {
      comments.add(jobId + '/' + value);
      await c.page.evaluate(([j, v]) => { findJob(j).job.comments.push({ id: 'c-' + v, author: 'x', text: v, when: 1 }); saveJobs(); }, [jobId, value]);
    } else if (roll < 0.6) {
      shared.add(value);
      await c.page.evaluate(([j, v]) => { findJob(j).job.notes = v; saveJobs(); }, [jobId, value]);
    } else if (roll < 0.68) {
      events.set('e-' + value, i);
      await c.page.evaluate((v) => { calendarEvents.push({ id: 'e-' + v, title: v, start: '2035-06-01', duration: 1 }); saveCalendarEvents(); }, value);
    } else if (roll < 0.72) {
      const mine = [...events].filter(([, who]) => who === i).map(([id]) => id);
      if (mine.length) {
        const id = pick(mine);
        events.delete(id);
        await c.page.evaluate((e) => { calendarEvents = calendarEvents.filter((x) => x.id !== e); saveCalendarEvents(); deleteCalendarEventFromShared(activeProjectId, e); }, id);
      }
    } else if (roll < 0.76) {
      log.add('did ' + value);
      await c.page.evaluate((v) => logActivity('did ' + v), value);
    } else if (roll < 0.84) {
      if (c.online) c.drop(); else await c.restore();
    } else if (roll < 0.88) {
      // The next answer gets lost on the way, then the line goes down.
      if (c.online) { c.lose = (dir, msg) => dir === 'down' && msg.type === 'ack'; await c.page.evaluate(() => flushPendingRoomPush()); await room.run(async () => {}); c.drop(); c.lose = null; }
    } else if (roll < 0.91) {
      room.storageFails = true; await c.page.evaluate(() => flushPendingRoomPush()); await c.page.waitForTimeout(20); await room.run(async () => {}); room.storageFails = false;
    } else if (roll < 0.94) {
      await c.page.evaluate(() => flushPendingRoomPush());
      const wasOnline = c.online;
      await c.closeTab();
      await c.open({ waitForLive: wasOnline });
      if (!wasOnline) await expect.poll(() => c.page.evaluate(() => typeof findJob === 'function' && !!findJob('job1'))).toBe(true);
    } else if (roll < 0.96) {
      await room.restart();
    } else await c.page.waitForTimeout(Math.floor(rnd() * 350));
  }

  for (const c of clients) if (!c.online) await c.restore();
  for (const c of clients) await c.settled();
  await expectSame(room, clients, PROJECT);

  const project = await room.project(PROJECT);
  for (const [key, value] of Object.entries(own)) {
    const [jobId, col] = key.split('/');
    expect(project.jobs[jobId].tasks.find((t) => t.columnId === col).notes, key).toBe(value);
  }
  const found = Object.values(project.jobs).flatMap((j) => j.comments.map((c) => j.id + '/' + c.text)).sort();
  expect(found).toEqual([...comments].sort());
  expect(Object.keys(project.calendarEvents).sort()).toEqual(['ev1', ...events.keys()].sort());
  Object.values(project.jobs).forEach((j) => expect(shared.has(j.notes), j.notes).toBe(true));
  // Activity lines: each once (the log keeps the last 200 or so).
  expect(project.activityLog.map((e) => e.what).filter((w) => w.startsWith('did ')).sort()).toEqual([...log].sort());
  await room.close();
});

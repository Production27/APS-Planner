const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession, mockRoomWebSocket } = require('./helpers');

// The "loading bars" (src/app/progress.ts): a Cut or Panel bar the worker has a number for gets a
// strip along its bottom and its percentage; a Board card gets the job's percentage after its
// title. The numbers come from POST /hub/progress; here they are made up for the starter jobs.
// PROGRESS_SHOTS=<folder> also saves pictures of the three views.
const SHOTS = process.env.PROGRESS_SHOTS || '';

async function open(page, numbers) {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  // seedSession answers every worker call with {}; this one route answers with numbers,
  // built from whatever jobs the page has (the first two tasks of each job).
  await page.route(WORKER_ORIGIN + '/hub/progress', async (route) => {
    const body = numbers ? await page.evaluate(() => {
      const out = { jobs: {}, phases: {}, tasks: {} };
      const steps = [100, 62, 35, 0];
      let n = 0;
      jobs.forEach((job) => {
        const phase = getJobPhases(job)[0];
        const tasks = (getPhaseSubUnits(phase)[0].tasks || []).filter((t) => t.id && !t.isDueMarker);
        tasks.slice(0, 2).forEach((t) => { out.tasks[t.id] = steps[n++ % steps.length]; });
        out.phases[job.id + '|' + (phase.id || '')] = { pct: 31, stage: 'Built', cut: 100, panel: 31 };
        out.jobs[job.id] = { pct: 31, stage: 'Built', cut: 100, panel: 31 };
      });
      return out;
    }) : {};
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  // The demo jobs' tasks start with no dates: give each job's first three tasks a few days around
  // today (the third one gets no number), the second one running over a weekend.
  await page.evaluate(() => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return toIsoDate(d); };
    jobs.forEach((job, i) => {
      const tasks = (getPhaseSubUnits(getJobPhases(job)[0])[0].tasks || []).filter((t) => t.id && !t.isDueMarker);
      [[-6, -4], [-3, 5], [6, 8]].forEach((r, k) => { if (tasks[k]) { tasks[k].start = day(r[0] + i); tasks[k].finish = day(r[1] + i); } });
    });
    renderAll();
  });
}

test('bars with a number get a loading strip and a percentage; cards get the job percentage', async ({ page }) => {
  await open(page, true);
  await page.evaluate(() => switchTabMorphed('gantt'));
  // Jobs view (the default): each job is one span, a piece per task
  await expect(page.locator('.job-span-task-solid .bar-progress').first()).toBeVisible();
  const pieces = await page.locator('.job-span-task-solid').count();
  expect(await page.locator('.job-span-task-solid .bar-progress').count()).toBeLessThan(pieces);   // pieces without a number stay plain
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: SHOTS + '/gantt.png' }); }

  await page.evaluate(() => switchTabMorphed('board'));
  await expect(page.locator('.board-card-title .job-pct').first()).toHaveText('Built 31%');
  await expect(page.locator('.board-card-title .job-pct').first()).toHaveAttribute('title', 'Cut 100% · Built 31%');
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: SHOTS + '/board.png' }); }

  await page.evaluate(() => switchTabMorphed('calendar'));
  // a job whose stages run on from one another is one bar: each stage's stretch has its own fill,
  // and the job's number follows its name
  await expect(page.locator('.cal-event-bar .cal-bar-segment .bar-progress').first()).toBeAttached();
  await expect(page.locator('.cal-event-bar .bar-pct').first()).toHaveText('Built 31%');
  expect(await page.locator('.cal-bar-segment .bar-progress').count()).toBeLessThan(await page.locator('.cal-bar-segment').count());
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: SHOTS + '/calendar.png' }); }
});

test('with no numbers nothing is drawn', async ({ page }) => {
  await open(page, false);
  await page.evaluate(() => switchTabMorphed('gantt'));
  await expect(page.locator('.task-bar').first()).toBeVisible();
  expect(await page.locator('.bar-progress, .bar-pct, .job-pct').count()).toBe(0);
});

test('a bar over two weeks fills its first week first', async ({ page }) => {
  await open(page, false);
  const r = await page.evaluate(() => [fillOfPiece(50, 10, 0, 5), fillOfPiece(50, 10, 5, 5), fillOfPiece(70, 10, 5, 5), fillOfPiece(100, 3, 0, 3), fillOfPiece(40, 0, 0, 0)]);
  expect(r.map((v) => Math.round(v * 100) / 100)).toEqual([1, 0, 0.4, 1, 0]);
});

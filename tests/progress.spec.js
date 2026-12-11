const { test, expect } = require('@playwright/test');
const { APP_URL, WORKER_ORIGIN, seedSession, mockRoomWebSocket } = require('./helpers');

// How far a job's stage is (src/app/progress.ts; Karl, 2026-12-11): a thin line under the Gantt's
// Task tag and a small number after a Board card's title. Only for Cut and Panel, only while the
// job is in that stage, and nothing on the Calendar or on the bars themselves.
// The numbers come from POST /hub/progress; here they are made up for the starter jobs, whose
// second stage is renamed "Cut" for the test.
// PROGRESS_SHOTS=<folder> also saves pictures of the views.
const SHOTS = process.env.PROGRESS_SHOTS || '';

async function open(page, numbers) {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  // seedSession answers every worker call with {}; this one route answers with numbers,
  // built from whatever jobs the page has.
  await page.route(WORKER_ORIGIN + '/hub/progress', async (route) => {
    const body = numbers ? await page.evaluate(() => {
      const out = { jobs: {}, phases: {}, tasks: {} };
      jobs.forEach((job) => {
        const phase = getJobPhases(job)[0];
        const tasks = (getPhaseSubUnits(phase)[0].tasks || []).filter((t) => t.id && !t.isDueMarker);
        if (tasks[1]) out.tasks[tasks[1].id] = 78;
        out.phases[job.id + '|' + (phase.id || '')] = { pct: 78, stage: 'Cut', cut: 78, panel: 31 };
        out.jobs[job.id] = { pct: 78, stage: 'Cut', cut: 78, panel: 31 };
      });
      return out;
    }) : {};
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  // The demo jobs' tasks start with no dates: give each job's first three tasks a few days around
  // today, and call the second stage "Cut" (the column and its tasks).
  await page.evaluate(() => {
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return toIsoDate(d); };
    const cutCol = BOARD_COLUMNS[1];
    cutCol.label = 'Cut';
    jobs.forEach((job, i) => {
      const tasks = (getPhaseSubUnits(getJobPhases(job)[0])[0].tasks || []).filter((t) => t.id && !t.isDueMarker);
      [[-6, -4], [-3, 5], [6, 8]].forEach((r, k) => { if (tasks[k]) { tasks[k].start = day(r[0] + i); tasks[k].finish = day(r[1] + i); } });
      tasks.forEach((t) => { if (t.columnId === cutCol.id) t.name = 'Cut'; });
    });
    renderAll();
  });
}

test('a job in Cut gets a line under its Task tag and a number on its Board card; nothing else is touched', async ({ page }) => {
  await open(page, true);
  await page.evaluate(() => switchTabMorphed('gantt'));
  const line = page.locator('.task-row .col-task .task-pct-line');
  await expect(line.first()).toBeVisible();
  await expect(line.first()).toHaveAttribute('title', 'Cut 78%');
  expect(await line.first().locator('i').evaluate((e) => e.style.width)).toBe('78%');
  // only rows whose tag says Cut have one
  const tags = await page.locator('.task-row .col-task').evaluateAll((cols) => cols.map((c) => [(c.querySelector('.task-row-pill') || {}).textContent || '', !!c.querySelector('.task-pct-line')]));
  expect(tags.some((t) => t[0] !== 'Cut')).toBe(true);
  tags.forEach((t) => expect(t[1]).toBe(t[0] === 'Cut'));
  // the bars and the job names are as they always were
  expect(await page.locator('.bar-progress, .bar-pct, .task-row .job-pct').count()).toBe(0);
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: SHOTS + '/gantt.png' }); }

  await page.evaluate(() => switchTabMorphed('board'));
  await expect(page.locator('.board-card-title .job-pct').first()).toHaveText('78%');
  await expect(page.locator('.board-card-title .job-pct').first()).toHaveAttribute('title', 'Cut 78%');
  // only the cards in the Cut column
  const cards = await page.locator('.board-card').evaluateAll((els) => els.map((e) => [(e.closest('[data-col-id], .board-column') || {}).textContent.indexOf('Cut') === 0 || !!(e.closest('.board-column') && /^\s*Cut/.test(e.closest('.board-column').textContent)), !!e.querySelector('.job-pct')]));
  expect(cards.some((c) => c[1])).toBe(true);
  expect(cards.some((c) => !c[1])).toBe(true);
  if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: SHOTS + '/board.png' }); }

  await page.evaluate(() => switchTabMorphed('calendar'));
  await expect(page.locator('.cal-event-bar').first()).toBeVisible();
  expect(await page.locator('.bar-progress, .bar-pct, .cal-event-bar .job-pct').count()).toBe(0);
});

test('with no numbers nothing is drawn', async ({ page }) => {
  await open(page, false);
  await page.evaluate(() => switchTabMorphed('gantt'));
  await expect(page.locator('.task-bar').first()).toBeVisible();
  expect(await page.locator('.task-pct-line, .bar-progress, .bar-pct, .job-pct').count()).toBe(0);
});

test('the number belongs to the stage the job is in', async ({ page }) => {
  await open(page, false);
  const r = await page.evaluate(() => {
    const p = { pct: 78, stage: 'Cut', cut: 78, panel: 31 };
    return [stagePct(p, 'Cut'), stagePct(p, 'Panel'), stagePct(p, 'Design'), stagePct(p, 'Deliver'), stagePct(null, 'Cut'), stagePct({ pct: 5, cut: null, panel: 5 }, 'cut')];
  });
  expect(r).toEqual([78, 31, null, null, null, null]);
});

test('Design is the share of its checklist that is ticked, while the card is in Design', async ({ page }) => {
  await open(page, false);
  const r = await page.evaluate(() => {
    const col = { id: 'd', label: 'Design', defaultChecklist: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'gone' }] };
    const card = { column: 'd', checklists: { d: [{ id: 'a', done: true }, { id: 'own', done: false }, { id: 'gone', done: true, removed: true }] } };
    return [
      designPct(card, col),                                             // a ticked of a, own, b, c
      designPct({ column: 'd' }, col),                                  // nothing touched yet
      designPct({ column: 'x', checklists: card.checklists }, col),     // the card is in another stage
      designPct(card, { id: 'd', label: 'Cut', defaultChecklist: [] }), // not Design
      designPct({ column: 'd', checklists: { d: [{ id: 'a', done: true }] } }, { id: 'd', label: 'Design' }),
      designPct({ column: 'd' }, { id: 'd', label: 'Design' }),
    ];
  });
  expect(r).toEqual([25, 0, null, null, 100, null]);
});

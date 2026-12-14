const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// The APS layer (src/app/areas.ts): the areas across the header (Scheduling, Design, Cut, Panel, Lumber),
// the picked area's pages as icons in the grey column on the left. Scheduling is TeamSync as it was.
// AREA_SHOTS=<folder> also saves pictures.
const SHOTS = process.env.AREA_SHOTS || '';
const HEADERS = { 'Access-Control-Allow-Origin': '*' };
const TODAY = '2026-12-11';

const today = {
  today: TODAY, canMark: true, feet: { today: 412, ext: 210, int: 202, week: 1151 },
  days: [{ date: TODAY, feet: 412, ext: 210, int: 202, jobs: [{ name: 'Howard Lake', feet: 300 }, { name: 'Modern Roots', feet: 112 }] }, { date: '2026-12-10', feet: 388, ext: 0, int: 388, jobs: [{ name: 'Howard Lake', feet: 388 }] }],
  now: [
    { projectId: 'p1', jobId: 'j1', name: 'Howard Lake', unit: 'F3 · Int NB', pct: 41, start: '2026-12-09', finish: TODAY, deliver: '2026-12-19', cut: 100 },
    { projectId: 'p1', jobId: 'j2', name: 'Sawatzke', unit: '', pct: null, start: TODAY, finish: TODAY, deliver: '2026-12-14', cut: 100 },
  ],
  next: [{ projectId: 'p1', jobId: 'j3', name: 'Highland', unit: '4 F1 · Ext', pct: null, start: '2026-12-16', finish: '2026-12-18', deliver: '', cut: 31 }],
};
const cut = { today: TODAY,
  now: [{ projectId: 'p1', jobId: 'j3', name: 'Highland', unit: '4 F1 · Ext', pct: 31, start: '2026-12-10', finish: '2026-12-15', panel: '2026-12-16' }],
  next: [{ projectId: 'p1', jobId: 'j4', name: 'Chad Hendrickson', unit: '', pct: null, start: '2026-12-14', finish: '2026-12-15', panel: '' }],
  saws: [{ saw: 'Saw 1', files: [{ file: 'HL41Ext', job: 'Highland', cut: 620, of: 2000, pct: 31, last: TODAY + 'T14:05' }, { file: 'Mystery', job: '', cut: 0, of: 40, pct: 0, last: '' }] }, { saw: 'Saw 2', files: [] }] };
const view = { job: { projectId: 'p1', jobId: 'j2', name: 'Sawatzke' }, canMark: true, today: TODAY, days: [], built: 0, total: 12,
  floors: [{ id: 'h|', label: 'All panels', hub: 'h', files: ['s.ehx'], groups: [{ name: 'Panels', kind: 'ext', panels: [{ id: '1E-1', f: 0, in: 144, k: 'ext', d: '' }] }], built: 0, total: 12 }] };

async function setup(page, { built = true, bunks = false, width = 1366, height = 800, before } = {}) {
  await page.setViewportSize({ width, height });
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  if (before) await page.addInitScript(before);
  const asked = [];
  await page.route('**/hub/built', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    asked.push(body);
    const reply = !built ? { jobs: [] } : body.action === 'jobs' ? { jobs: [{ projectId: 'p1', jobId: 'j1', name: 'Howard Lake', rank: 0, built: 0, total: 100 }, { projectId: 'p1', jobId: 'j2', name: 'Sawatzke', rank: 0, built: 0, total: 12 }], canMark: true }
      : body.action === 'today' ? today : body.action === 'cut' ? cut : Object.assign({}, view, { job: { projectId: 'p1', jobId: body.jobId, name: body.jobId === 'j2' ? 'Sawatzke' : 'Howard Lake' } });
    route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify(reply) });
  });
  if (bunks) {
    await page.route('**/bo/open', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify({ url: 'https://aps-planner-staging.production-db3.workers.dev/bo/s/abc.def/' }) }));
    await page.route('https://aps-planner-staging.production-db3.workers.dev/bo/s/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>bo</title><h1>Bunk Organizer here</h1>' }));
  }
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  return asked;
}

test('areas: Scheduling is TeamSync as it was; the areas run across the header, the pages are icons in the grey column', async ({ page }) => {
  await setup(page, { bunks: true, width: 1500 });
  // the header across the top holds the logo and name, then the areas
  const rail = await page.locator('#areaRail').boundingBox();
  const brand = await page.locator('.app-nav-brand').boundingBox();
  expect(rail.y + rail.height).toBeLessThanOrEqual(61);
  expect(rail.x).toBeGreaterThan(brand.x + brand.width - 1);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveText(['Scheduling', 'Cut', 'Panel', 'Lumber']);   // the Bunk Organizer is a Panel page: no Design yet
  const sched = await page.locator('#area-sched').boundingBox();
  const cutBtn = await page.locator('#area-cut').boundingBox();
  expect(Math.abs(cutBtn.y - sched.y)).toBeLessThan(2);   // side by side
  expect(cutBtn.x).toBeGreaterThan(sched.x + sched.width - 1);
  // the header is the project's theme color, as the Home banner, on every area
  const theme = await page.evaluate(() => { const c = getComputedStyle(document.documentElement); const d = document.createElement('div'); d.style.background = 'linear-gradient(90deg, ' + c.getPropertyValue('--primary') + ', ' + c.getPropertyValue('--primary-light') + ')'; document.body.appendChild(d); const v = getComputedStyle(d).backgroundImage; d.remove(); return v; });
  expect(await page.locator('#appNav').evaluate((el) => getComputedStyle(el).backgroundImage)).toBe(theme);
  await expect(page.locator('#appNavPage')).toBeVisible();
  await expect(page.locator('#appNavPage')).toHaveText('Home');
  const name = await page.locator('#appNavPage').boundingBox();
  expect(name.y).toBeGreaterThan(rail.y + rail.height - 1);   // the page's name is under the header
  await expect(page.locator('#area-sched')).toHaveClass(/active/);
  // the open area's pages are icons in the column on the left (the name is the tooltip); only Scheduling's show
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(6);
  await expect(page.locator('#tab-home')).toHaveAttribute('title', 'Home');
  await expect(page.locator('#tab-home .nav-tab-label')).toBeHidden();
  const tabs = await page.locator('#appNavNotch').boundingBox();
  const menu = await page.locator('#jobRailToggleBtn').boundingBox();
  expect(tabs.x).toBeLessThan(2);
  expect(tabs.width).toBeLessThanOrEqual(69);
  expect(menu.y).toBeGreaterThan(rail.y + rail.height - 1);   // the jobs button tops the column, under the header
  expect(tabs.y).toBeGreaterThan(menu.y + menu.height - 1);
  await page.locator('#tab-gantt').click();
  await expect(page.locator('#panel-gantt')).toHaveClass(/active/);
  await expect(page.locator('#area-sched')).toHaveClass(/active/);
  // the area buttons stay in one spot whatever the page's name (Karl, 2026-12-12)
  const spot = async () => (await page.locator('#area-cut').boundingBox()).x;
  const cutX = await spot();
  await page.locator('#area-panel').click();
  await page.locator('#tab-bunks').click();
  await expect(page.locator('#appNavPage')).toHaveText('Bunk Organizer');
  expect(await spot()).toBe(cutX);
  await page.locator('#area-sched').click();
  await page.locator('#tab-gantt').click();
  expect(await spot()).toBe(cutX);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/sched-gantt.png' }); }
  // Calendar keeps its controls in the top bar
  await page.locator('#tab-calendar').click();
  await expect(page.locator('#appNavCtlCalendar #calTodayBtn')).toBeVisible();
  await expect(page.locator('#tab-gantt')).toBeVisible();
  // ...in the row under the header, beside the page's name
  const ctl = await page.locator('#appNavCtlCalendar').boundingBox();
  const nameBox = await page.locator('#appNavPage').boundingBox();
  expect(ctl.y).toBeGreaterThan(59);
  expect(ctl.x).toBeGreaterThan(nameBox.x + nameBox.width - 1);
  expect(ctl.x + ctl.width).toBeLessThanOrEqual(1500);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/sched-calendar.png' }); }
});

test('areas: Panel opens on Today; a job there opens the Built page on it; Feet per day lists the days', async ({ page }) => {
  const asked = await setup(page);
  await expect(page.locator('#area-design')).toBeHidden();
  await page.locator('#area-panel').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#area-panel')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Built', 'Feet per day']);   // (the Bunk Organizer joins them when it is switched on)
  await expect(page.locator('.pt-big').first()).toHaveText('412 ft');
  await expect(page.locator('.pt-big').nth(1)).toHaveText('1,151 ft');
  await expect(page.locator('.pt-open')).toHaveCount(2);
  await expect(page.locator('.pt-open').first()).toContainText('Howard Lake');
  await expect(page.locator('.pt-open').first()).toContainText('F3 · Int NB · due today');
  await expect(page.locator('.pt-open .pt-pct').first()).toHaveText('41%');
  await expect(page.locator('#ptodayBody')).toContainText('Coming from Cut');
  await expect(page.locator('#ptodayBody')).toContainText('cut 31%');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-today.png' }); }

  await page.locator('.pt-open').nth(1).click();                       // Sawatzke
  await expect(page.locator('#panel-built')).toHaveClass(/active/);
  await expect(page.locator('#builtJob')).toHaveValue('p1|j2');
  expect(asked.some((b) => b.action === 'get' && b.jobId === 'j2')).toBe(true);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-built.png' }); }

  await page.locator('#tab-pfeet').click();
  await expect(page.locator('.pt-table tr')).toHaveCount(3);
  await expect(page.locator('.pt-table tr').nth(1)).toContainText('Today');
  await expect(page.locator('.pt-table tr').nth(1)).toContainText('Howard Lake 300, Modern Roots 112');

  // back to Scheduling: the page you were on there
  await page.locator('#area-sched').click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(6);
});

test('areas: Cut shows what each saw cut last, the jobs being cut and what is next; Saws lists the files', async ({ page }) => {
  await setup(page);
  await page.locator('#area-cut').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Saws']);
  await expect(page.locator('#appNavPage')).toHaveText('Today');
  await expect(page.locator('#ctodayBody .pt-top .pt-box')).toHaveCount(2);
  await expect(page.locator('#ctodayBody .pt-top .pt-box').first()).toContainText('Highland');
  await expect(page.locator('#ctodayBody .pt-top .pt-box').first()).toContainText('HL41Ext · 31% · last cut today 2:05 PM');
  await expect(page.locator('#ctodayBody .pt-top .pt-box').nth(1)).toContainText('nothing cut lately');
  await expect(page.locator('#ctodayBody')).toContainText('Cutting now');
  await expect(page.locator('#ctodayBody .pt-pct').first()).toHaveText('31%');
  await expect(page.locator('#ctodayBody')).toContainText('4 F1 · Ext · due Tue, 12/15 · panel starts Wed, 12/16');
  await expect(page.locator('#ctodayBody')).toContainText('Coming from Design');
  await expect(page.locator('#ctodayBody')).toContainText('cut starts Mon, 12/14');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/cut-today.png' }); }
  await page.locator('#tab-csaws').click();
  await expect(page.locator('#panel-csaws')).toHaveClass(/active/);
  await expect(page.locator('#csawsBody .ct-table tr')).toHaveCount(3);
  await expect(page.locator('#csawsBody .ct-table tr').nth(1)).toContainText('620 of 2,000');
  await expect(page.locator('#csawsBody .ct-table tr').nth(2)).toContainText('no job matched');
  await expect(page.locator('#csawsBody')).toContainText('Nothing loaded in the last three weeks.');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/cut-saws.png' }); }
});

test('areas: TeamSync opens on the area you used last', async ({ page }) => {
  await setup(page, { before: () => localStorage.setItem('teamsync_area_v1', 'panel') });
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#area-panel')).toHaveClass(/active/);
});

test('areas on a phone: a strip of areas above the pages, only when there is more than one', async ({ page }) => {
  await setup(page, { width: 390, height: 780 });
  await expect(page.locator('#areaRail')).toBeVisible();
  const areas = await page.locator('#areaRail').boundingBox();
  const pages = await page.locator('#appNavNotch').boundingBox();
  expect(pages.y).toBeGreaterThan(areas.y + areas.height - 1);
  await page.locator('#area-panel').click();
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'ptoday');
  await expect(page.locator('.pt-big').first()).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/phone-panel.png' }); }
});

test('areas on a phone: with only Scheduling there is no strip', async ({ page }) => {
  await setup(page, { built: false, width: 390, height: 780 });
  await expect(page.locator('#tab-jobs')).toBeVisible();
  await expect(page.locator('#areaRail')).toBeHidden();
});

test('areas: Design lists the jobs in the Design stage with their checklist, and ticks an item there', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#area-design')).toBeHidden();             // this project's Board has no Design stage
  const names = await page.evaluate(() => {
    BOARD_COLUMNS.push({ id: 'sold', label: 'Sold', defaultChecklist: [{ id: 's1', text: 'P.O. number assigned' }] },
      { id: 'design', label: 'Design', defaultChecklist: [{ id: 'd1', text: 'Submittals in' }, { id: 'd2', text: 'Panel review' }, { id: 'd3', text: 'Elevation sheets' }, { id: 'd4', text: 'Karl released it to the shop' }] },
      { id: 'cut', label: 'Cut' });
    const out = [];
    boardCards.slice(0, 3).forEach((card, i) => {
      card.column = i === 2 ? 'sold' : 'design';
      card.manualColumn = card.column; card.manualColumnUntil = Date.now() + 3600000;   // the stage is held, as after a drag on the Board
      const job = jobs.find((j) => j.id === card.jobId);
      out.push(job.name);
      if (i === 0) {
        card.checklists = { design: [{ id: 'd1', text: 'Submittals in', done: true }] };
        const t = { id: 'cutx', name: 'Cut', columnId: 'cut', start: '2031-03-03', finish: '2031-03-04', order: 9 };
        (job.phases && job.phases.length ? job.phases.find((p) => (p.id || null) === (card.phaseId || null)).tasks : job.tasks).push(t);
      }
    });
    renderAll();
    return out;
  });
  await expect(page.locator('#area-design')).toBeVisible();
  await page.locator('#area-design').click();
  await expect(page.locator('#panel-dtoday')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Checklist']);
  // the job with a Cut date comes first: 1 of 4 done, what is next, when Cut starts
  const first = page.locator('#dtodayBody .pt-open').first();
  await expect(page.locator('#dtodayBody .pt-open')).toHaveCount(2);
  await expect(first).toContainText(names[0]);
  await expect(first).toContainText('1 of 4 done · next: Panel review · cut starts Mon, 3/3');
  await expect(first.locator('.pt-pct')).toHaveText('25%');
  await expect(page.locator('#dtodayBody')).toContainText('Coming from Sold');
  await expect(page.locator('#dtodayBody')).toContainText('0 of 1 done · next: P.O. number assigned');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/design-today.png' }); }

  await first.click();                                                  // opens that job's checklist
  await expect(page.locator('#panel-dlist')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Design checklist');
  const box = page.locator('#dlistBody .pt-box').first();
  await expect(box.locator('.dl-item')).toHaveCount(4);
  await expect(box.locator('.dl-item.done')).toHaveCount(1);
  await box.locator('.dl-item', { hasText: 'Panel review' }).locator('input').check();
  await expect(page.locator('#dlistBody .pt-box').first().locator('.dl-item.done')).toHaveCount(2);
  await expect(page.locator('#dlistBody .pt-box').first().locator('.dl-head span')).toContainText('2 of 4');
  // it is the card's own checklist that changed
  expect(await page.evaluate(() => boardCards[0].checklists.design.filter((i) => i.done).map((i) => i.id))).toEqual(['d1', 'd2']);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/design-list.png' }); }
});

test('areas: Lumber is a placeholder page until Dwight\'s program is ready', async ({ page }) => {
  await setup(page);
  await page.locator('#area-lumber').click();
  await expect(page.locator('#panel-lyard')).toHaveClass(/active/);
  await expect(page.locator('#area-lumber')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Lumber']);
  await expect(page.locator('#lyardBody')).toContainText('Dwight');
  await expect(page.locator('#lyardBody .ly-row')).toHaveCount(4);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/lumber.png' }); }
});

test('areas: no Lumber area without the APS pages', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#area-lumber')).toBeHidden();
});

test('areas: Panel Checklist ticks the Panel checklist; Deliver lists the deliveries by week with the Deliver checklist', async ({ page }) => {
  await setup(page, { built: false });
  const names = await page.evaluate(() => {
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const add = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
    const today = iso(new Date());
    const dow = new Date(today + 'T12:00:00').getDay();
    let monday = add(today, -((dow + 6) % 7));
    if (dow === 6 || dow === 0) monday = add(monday, 7);
    const thisWeek = dow === 6 || dow === 0 ? monday : today;
    const nextWeek = add(monday, 8);
    BOARD_COLUMNS.push({ id: 'cut', label: 'Cut' },
      { id: 'panel', label: 'Panel', defaultChecklist: [{ id: 'p1', text: 'Exterior walls built' }, { id: 'p2', text: 'Interior walls built' }, { id: 'p3', text: 'Bunks stacked and labeled' }] },
      { id: 'deliver', label: 'Deliver', defaultChecklist: [{ id: 'v1', text: 'Trucks planned' }, { id: 'v2', text: 'Delivery ticket made' }, { id: 'v3', text: 'Delivered' }] });
    const out = [];
    const plan = [
      { column: 'panel', tasks: [['panel', add(today, -3), add(today, -1)], ['deliver', thisWeek, thisWeek]], checklists: { panel: [{ id: 'p1', text: 'Exterior walls built', done: true }] } },
      { column: 'cut', tasks: [['panel', nextWeek, nextWeek], ['deliver', add(nextWeek, 1), add(nextWeek, 1)]] },
      { column: 'deliver', tasks: [['deliver', add(today, -3), add(today, -3)]] },
    ];
    boardCards.slice(0, 3).forEach((card, i) => {
      const p = plan[i];
      card.column = p.column; card.manualColumn = card.column; card.manualColumnUntil = Date.now() + 3600000;
      if (p.checklists) card.checklists = p.checklists;
      const job = jobs.find((j) => j.id === card.jobId);
      out.push(job.name);
      const list = job.phases && job.phases.length ? job.phases.find((ph) => (ph.id || null) === (card.phaseId || null)).tasks : job.tasks;
      p.tasks.forEach(([col, start, finish], k) => list.push({ id: 'x' + i + k, name: col, columnId: col, start, finish, order: 20 + k }));
    });
    renderAll();
    return out;
  });
  await expect(page.locator('#area-panel')).toBeVisible();
  await page.locator('#area-panel').click();
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(2);
  await expect(page.locator('#tab-plist')).toBeVisible();
  await expect(page.locator('#tab-pdeliver')).toBeVisible();
  // with no Built page here, Panel opens on its Checklist
  await expect(page.locator('#panel-plist')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Panel checklist');
  // the job in Panel: its checklist, late (Panel was due yesterday)
  const job = page.locator('#plistBody .pl-job');
  await expect(job).toHaveCount(1);
  await expect(job).toContainText(names[0]);
  await expect(job.locator('.dl-head span')).toHaveText('1 of 3');
  await expect(job.locator('.pl-sub')).toHaveClass(/late/);
  await expect(job.locator('.pl-sub')).toContainText('was due');
  await expect(page.locator('#plistBody')).toContainText('Coming from Cut');
  await expect(page.locator('#plistBody .pl-next')).toContainText(names[1]);
  await job.locator('.dl-item', { hasText: 'Interior walls built' }).locator('input').check();
  await expect(page.locator('#plistBody .pl-job .dl-head span')).toHaveText('2 of 3');
  expect(await page.evaluate(() => boardCards[0].checklists.panel.filter((i) => i.done).map((i) => i.id))).toEqual(['p1', 'p2']);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-checklist.png' }); }

  // the trucks the Bunk Organizer planned for the job delivering this week
  const jid = await page.evaluate(() => boardCards[0].jobId);
  await page.route('**/hub/built', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.action !== 'trucks') return route.fallback();
    route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify({ jobs: [{ projectId: 'p1', jobId: jid, plans: [{ project: 'X', floor: '1', label: '', trucks: 4, hand: false }] }] }) });
  });
  await page.locator('#tab-pdeliver').click();
  await expect(page.locator('#appNavPage')).toHaveText('Deliver');
  // a delivery whose day passed with nothing ticked
  await expect(page.locator('#pdeliverBody .pd-passed')).toContainText(names[2]);
  await expect(page.locator('#pdeliverBody .pd-passed')).toContainText('nothing ticked on the Deliver checklist');
  // this week: the job in Panel, with how far its Panel checklist is and the Deliver checklist as buttons
  const week = page.locator('#pdeliverBody .pt-box', { hasText: 'This week' });
  await expect(week.locator('.pd-row')).toHaveCount(1);
  await expect(week.locator('.pd-row')).toContainText(names[0]);
  await expect(week.locator('.pd-row')).toContainText('Panel checklist 2 of 3');
  await expect(week.locator('.pd-row')).toContainText('4 trucks planned in Bunk Organizer');
  await expect(week.locator('.pd-pill')).toHaveText(['Trucks planned', 'Delivery ticket made', 'Delivered']);
  await week.locator('.pd-pill', { hasText: 'Trucks planned' }).click();
  await expect(page.locator('#pdeliverBody .pt-box', { hasText: 'This week' }).locator('.pd-pill.done')).toHaveText(['Trucks planned']);
  expect(await page.evaluate(() => boardCards[0].checklists.deliver.filter((i) => i.done).map((i) => i.id))).toEqual(['v1']);
  // next week: the job coming from Cut, just its count
  const next = page.locator('#pdeliverBody .pt-box', { hasText: 'Next week' });
  await expect(next.locator('.pd-row')).toContainText(names[1]);
  await expect(next.locator('.pd-row .pt-side')).toHaveText('0 of 3');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-deliver.png' }); }
});

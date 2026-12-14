const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// The APS layer (src/app/areas.ts): the areas across the header (Scheduling, Design, Cut, Panel, Deliver, Lumber),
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

async function setup(page, { built = true, bunks = false, width = 1366, height = 800, before, mock = {}, gate } = {}) {
  await page.setViewportSize({ width, height });
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  if (before) await page.addInitScript(before);
  const asked = [];
  const replies = Object.assign({ today, cut, jobs: [] }, mock);
  await page.route('**/hub/built', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    asked.push(body);
    if (gate && (body.action === 'cut' || body.action === 'today')) await gate;   // the saws' and the feet's answers held back
    const reply = !built ? { jobs: [] } : body.action === 'jobs' ? { jobs: [{ projectId: 'p1', jobId: 'j1', name: 'Howard Lake', rank: 0, built: 0, total: 100 }, { projectId: 'p1', jobId: 'j2', name: 'Sawatzke', rank: 0, built: 0, total: 12 }].concat(replies.jobs), canMark: true }
      : body.action === 'today' ? replies.today : body.action === 'cut' ? replies.cut : Object.assign({}, view, { job: { projectId: 'p1', jobId: body.jobId, name: body.jobId === 'j2' ? 'Sawatzke' : 'Howard Lake' } });
    if (reply === 'fail') return route.fulfill({ status: 500, contentType: 'application/json', headers: HEADERS, body: JSON.stringify({ error: 'down' }) });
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

// Puts Board stages on the open project and moves the starter jobs' cards into them (held there, as
// after a drag on the Board). plan: [{ job: 'job-1', column: 'panel', tasks: [[stage, start, finish]]
// (days from today), checklists }]. Returns each job's name and card id.
async function stages(page, columns, plan) {
  return page.evaluate(([cols, rows]) => {
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const add = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    BOARD_COLUMNS.push(...cols);
    const out = rows.map((p, i) => {
      const card = boardCards.find((c) => c.jobId === p.job);
      card.column = p.column; card.manualColumn = card.column; card.manualColumnUntil = Date.now() + 3600000;
      if (p.checklists) card.checklists = p.checklists;
      const job = jobs.find((j) => j.id === card.jobId);
      const list = job.phases && job.phases.length ? job.phases.find((ph) => (ph.id || null) === (card.phaseId || null)).tasks : job.tasks;
      (p.tasks || []).forEach(([col, a, b], k) => list.push({ id: 'st' + i + k, name: col, columnId: col, start: add(a), finish: add(b), order: 20 + k }));
      return { name: job.name, card: String(card.id) };
    });
    renderAll();
    return out;
  }, [columns, plan]);
}
const PANEL_STAGES = [{ id: 'cut', label: 'Cut', defaultChecklist: [{ id: 'c1', text: 'Saw files loaded' }, { id: 'c2', text: 'All pieces cut' }] },
  { id: 'panel', label: 'Panel', defaultChecklist: [{ id: 'p1', text: 'Exterior walls built' }, { id: 'p2', text: 'Interior walls built' }, { id: 'p3', text: 'Bunks stacked and labeled' }] },
  { id: 'deliver', label: 'Deliver', defaultChecklist: [{ id: 'v1', text: 'Trucks planned' }] }];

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
  // Home is no area's page: nothing lit, no page icons
  await expect(page.locator('#areaRail .area-btn.active')).toHaveCount(0);
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(0);
  await page.locator('#area-sched').click();
  await expect(page.locator('#area-sched')).toHaveClass(/active/);
  // the open area's pages are icons in the column on the left (the name is the tooltip); only Scheduling's show
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(5);
  await expect(page.locator('#tab-home')).toHaveCount(0);
  await expect(page.locator('#tab-checklist')).toHaveAttribute('title', 'My Checklist');
  await expect(page.locator('#tab-checklist .nav-tab-label')).toBeHidden();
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
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Bunk Organizer');
  expect(await spot()).toBe(cutX);
  await page.locator('#area-sched').click();   // Scheduling opens the page used last there
  await expect(page.locator('#panel-gantt')).toHaveClass(/active/);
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

test("areas: Panel Today lists the jobs in the Panel stage with their checklist; a job's name opens its card, Built opens the Built page; the feet per day are on the Built page", async ({ page }) => {
  const asked = await setup(page, { mock: {
    jobs: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', rank: 0, built: 0, total: 50 }],
    today: Object.assign({}, today, {
      now: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', unit: '', pct: 41, start: '2026-12-09', finish: TODAY, deliver: '2026-12-19', cut: 100 }],
      next: [{ projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: '', pct: null, start: '2026-12-16', finish: '2026-12-18', deliver: '', cut: 31 },
        { projectId: 'p1', jobId: 'jx', name: 'Highland', unit: '4 F1 · Ext', pct: null, start: '2026-12-16', finish: '2026-12-18', deliver: '', cut: 0 }],
    }),
  } });
  await expect(page.locator('#area-design')).toBeHidden();
  const names = await stages(page, PANEL_STAGES, [
    { job: 'job-1', column: 'panel', tasks: [['panel', -3, -1], ['deliver', 2, 2]], checklists: { panel: [{ id: 'p1', text: 'Exterior walls built', done: true }] } },
    { job: 'job-2', column: 'cut', tasks: [['panel', 5, 5]] },
  ]);
  await page.locator('#area-panel').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#area-panel')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Built']);   // (the Bunk Organizer joins them when it is switched on; Deliver is its own area)
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Today');
  await expect(page.locator('.pt-big').first()).toHaveText('412 ft');
  await expect(page.locator('.pt-big').nth(1)).toHaveText('1,151 ft');
  // the job in Panel: its name, late (Panel was due yesterday), when it delivers, how far it is built
  const row = page.locator('#ptodayBody .st-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.st-name')).toHaveText(names[0].name);
  await expect(row.locator('small')).toContainText('was due');
  await expect(row.locator('small')).toContainText('delivers');
  await expect(row.locator('small')).toHaveClass(/st-late/);
  await expect(row.locator('.pt-pct')).toHaveText('41%');
  // coming from Cut: the job matched to its card (its name opens it), one with no card is plain text
  const coming = page.locator('#ptodayBody .pt-box', { hasText: 'Coming from Cut' });
  await expect(coming.locator('.pt-row')).toHaveCount(2);
  await expect(coming.locator('.pt-row').first().locator('.st-name')).toHaveText(names[1].name);
  await expect(coming.locator('.pt-row').first()).toContainText('cut 31%');
  await expect(coming.locator('.pt-row').nth(1).locator('.st-name')).toHaveCount(0);
  await expect(coming.locator('.pt-row').nth(1)).toContainText('Highland');

  // the row starts closed; its button opens the Panel checklist to tick right there
  const toggle = row.locator('.st-toggle');
  await expect(toggle).toHaveText('Panel checklist 1 of 3');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(row.locator('.dl-item')).toHaveCount(0);
  await toggle.click();
  await expect(page.locator('#ptodayBody .st-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#ptodayBody .st-row .dl-item')).toHaveCount(3);
  await page.locator('#ptodayBody .dl-item', { hasText: 'Interior walls built' }).locator('input').check();
  await expect(page.locator('#ptodayBody .st-toggle')).toHaveText('Panel checklist 2 of 3');
  await expect(page.locator('#ptodayBody .dl-item.done')).toHaveCount(2);
  expect(await page.evaluate(() => boardCards.find((c) => c.jobId === 'job-1').checklists.panel.filter((i) => i.done).map((i) => i.id))).toEqual(['p1', 'p2']);
  // the opened row stays open when the page is redrawn (here: someone else ticks an item)
  await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); boardCards.find((c) => c.jobId === 'job-1').checklists.panel.find((i) => i.id === 'p3').done = true; renderAll(); });
  await expect(page.locator('#ptodayBody .st-toggle')).toHaveText('Panel checklist 3 of 3');
  await expect(page.locator('#ptodayBody .st-row .dl-item')).toHaveCount(3);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-today.png' }); }

  // the job's name opens the card window, the same one the Board opens; the page follows what changed there
  await page.locator('#ptodayBody .st-row .st-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0].name);
  await page.locator('#c_title').fill('Renamed In The Window');
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  await expect(page.locator('#ptodayBody .st-row .st-name')).toHaveText('Renamed In The Window');
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);

  // the small Built button opens the Built page on that job
  await page.locator('#ptodayBody .st-row [data-built]').click();
  await expect(page.locator('#panel-built')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Built');
  await expect(page.locator('#builtJob')).toHaveValue('p1|job-1');
  expect(asked.some((b) => b.action === 'get' && b.jobId === 'job-1')).toBe(true);
  // the feet per day, all jobs, at the bottom of the Built page
  const feet = page.locator('#builtBody .built-feet');
  await expect(feet.locator('.pt-cap')).toHaveText('Feet per day, all jobs');
  await expect(feet.locator('tr')).toHaveCount(3);
  await expect(feet.locator('tr').nth(1)).toContainText('Today');
  await expect(feet.locator('tr').nth(1)).toContainText('Howard Lake 300, Modern Roots 112');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-built.png', fullPage: true }); }

  // back to Scheduling: its first page, My Checklist (Home is not one of its pages)
  await page.locator('#area-sched').click();
  await expect(page.locator('#panel-checklist')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(5);
});

test('areas: the pages that were folded into Today are gone', async ({ page }) => {
  await setup(page);
  for (const id of ['dlist', 'plist', 'pfeet']) {
    await expect(page.locator('#tab-' + id)).toHaveCount(0);
    await expect(page.locator('#panel-' + id)).toHaveCount(0);
  }
  // a page that is no longer there lands on Home instead of breaking
  await page.evaluate(() => switchTab('plist'));
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
});

test("areas: Cut Today shows the saws, the jobs in the Cut stage with the saws' percent and the Cut checklist, what is next; Saws lists the files", async ({ page }) => {
  await setup(page, { mock: { cut: Object.assign({}, cut, {
    now: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', unit: '', pct: 31, start: '2026-12-10', finish: '2026-12-15', panel: '2026-12-16' },
      { projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: 'Ext', pct: 50, start: '2026-12-10', finish: '2026-12-15', panel: '' },
      { projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: 'Int', pct: 10, start: '2026-12-10', finish: '2026-12-15', panel: '' }],
  }) } });
  const names = await stages(page, [{ id: 'design', label: 'Design' }].concat(PANEL_STAGES), [
    { job: 'job-1', column: 'cut', tasks: [['cut', -1, 1], ['panel', 2, 3]] },
    { job: 'job-2', column: 'cut', tasks: [['cut', 0, 2]] },
  ]);
  await page.locator('#area-cut').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Saws']);
  await expect(page.locator('#appNavPage')).toHaveText('Cut · Today');
  await expect(page.locator('#ctodayBody .pt-top .pt-box')).toHaveCount(2);
  await expect(page.locator('#ctodayBody .pt-top .pt-box').first()).toContainText('Highland');
  await expect(page.locator('#ctodayBody .pt-top .pt-box').first()).toContainText('HL41Ext · 31% · last cut today 2:05 PM');
  await expect(page.locator('#ctodayBody .pt-top .pt-box').nth(1)).toContainText('nothing cut lately');
  await expect(page.locator('#ctodayBody')).toContainText('Cutting now');
  // one saw row for the job: the meter; two (exterior and interior): each part's percent in the short line
  const one = page.locator('#ctodayBody .st-row', { hasText: names[0].name });
  await expect(one.locator('.pt-pct')).toHaveText('31%');
  await expect(one.locator('small')).toContainText('panel starts');
  const two = page.locator('#ctodayBody .st-row', { hasText: names[1].name });
  await expect(two.locator('.pt-pct')).toHaveCount(0);
  await expect(two.locator('small')).toContainText('Ext 50% cut, Int 10% cut');
  await expect(one.locator('.st-toggle')).toHaveText('Cut checklist 0 of 2');
  await one.locator('.st-toggle').click();
  await page.locator('#ctodayBody .st-row', { hasText: names[0].name }).locator('.dl-item', { hasText: 'Saw files loaded' }).locator('input').check();
  await expect(page.locator('#ctodayBody .st-row', { hasText: names[0].name }).locator('.st-toggle')).toHaveText('Cut checklist 1 of 2');
  // what is next: a job with no Board card is plain text
  const coming = page.locator('#ctodayBody .pt-box', { hasText: 'Coming from Design' });
  await expect(coming).toContainText('Chad Hendrickson');
  await expect(coming).toContainText('cut starts Mon, 12/14');
  await expect(coming.locator('.st-name')).toHaveCount(0);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/cut-today.png' }); }
  // the job's name opens its card window
  await one.locator('.st-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0].name);
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);

  await page.locator('#tab-csaws').click();
  await expect(page.locator('#panel-csaws')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Cut · Saws');
  await expect(page.locator('#csawsBody .ct-table tr')).toHaveCount(3);
  await expect(page.locator('#csawsBody .ct-table tr').nth(1)).toContainText('620 of 2,000');
  await expect(page.locator('#csawsBody .ct-table tr').nth(2)).toContainText('no job matched');
  await expect(page.locator('#csawsBody')).toContainText('Nothing loaded in the last three weeks.');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/cut-saws.png' }); }
});

test("areas: Cut Today still shows the jobs and their checklist when the saws' numbers do not load", async ({ page }) => {
  await setup(page, { mock: { cut: 'fail' } });
  const names = await stages(page, PANEL_STAGES, [{ job: 'job-1', column: 'cut', tasks: [['cut', 0, 1]] }]);
  await page.locator('#area-cut').click();
  await expect(page.locator('#ctodayBody')).toContainText("The saws' numbers couldn't be loaded");
  await expect(page.locator('#ctodayBody .st-row .st-name')).toHaveText(names[0].name);
  await expect(page.locator('#ctodayBody .st-row .st-toggle')).toHaveText('Cut checklist 0 of 2');
  await expect(page.locator('#ctodayBody .pt-top')).toHaveCount(0);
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
  await stages(page, PANEL_STAGES, [{ job: 'job-1', column: 'panel', tasks: [['panel', 0, 1], ['deliver', 2, 2]] }]);
  await page.locator('#area-panel').click();
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'ptoday');
  await expect(page.locator('.pt-big').first()).toBeVisible();
  // the rows on a phone: the checklist opens under the row; names and buttons are easy to tap
  await page.locator('#ptodayBody .st-toggle').click();
  await expect(page.locator('#ptodayBody .st-row .dl-item')).toHaveCount(3);
  for (const sel of ['#ptodayBody .st-name', '#ptodayBody .st-toggle']) expect((await page.locator(sel).first().boundingBox()).height).toBeGreaterThanOrEqual(32);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/phone-panel.png' }); }
});

test('areas on a phone: with only Scheduling there is no strip', async ({ page }) => {
  await setup(page, { built: false, width: 390, height: 780 });
  await expect(page.locator('#tab-jobs')).toBeVisible();
  await expect(page.locator('#areaRail')).toBeHidden();
});

test('areas: Design Today lists the jobs in the Design stage; a row opens its checklist to tick; a name opens the card', async ({ page }) => {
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
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today']);
  await expect(page.locator('#appNavPage')).toHaveText('Design · Today');
  // the job with a Cut date comes first: what is next, when Cut starts, 1 of 4 done
  const rows = page.locator('#dtodayBody .st-row');
  await expect(rows).toHaveCount(2);
  const first = rows.first();
  await expect(first.locator('.st-name')).toHaveText(names[0]);
  await expect(first.locator('small')).toHaveText('next: Panel review · cut starts Mon, 3/3');
  await expect(first.locator('.pt-pct')).toHaveText('25%');
  await expect(first.locator('.st-toggle')).toHaveText('Design checklist 1 of 4');
  await expect(page.locator('#dtodayBody')).toContainText('Coming from Sold');
  await expect(page.locator('#dtodayBody')).toContainText('0 of 1 done · next: P.O. number assigned');
  await expect(page.locator('#dtodayBody .dl-item')).toHaveCount(0);                  // rows start closed
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/design-today.png' }); }

  // the row opens its design checklist right there; a tick is the card's own checklist
  await first.locator('.st-toggle').click();
  const open = page.locator('#dtodayBody .st-row').first();
  await expect(open.locator('.dl-item')).toHaveCount(4);
  await expect(open.locator('.dl-item.done')).toHaveCount(1);
  await open.locator('.dl-item', { hasText: 'Panel review' }).locator('input').check();
  await expect(page.locator('#dtodayBody .st-row').first().locator('.dl-item.done')).toHaveCount(2);
  await expect(page.locator('#dtodayBody .st-row').first().locator('.st-toggle')).toHaveText('Design checklist 2 of 4');
  await expect(page.locator('#dtodayBody .st-row').first().locator('.pt-pct')).toHaveText('50%');
  expect(await page.evaluate(() => boardCards[0].checklists.design.filter((i) => i.done).map((i) => i.id))).toEqual(['d1', 'd2']);
  await expect(page.locator('#dtodayBody .st-row').nth(1).locator('.dl-item')).toHaveCount(0);   // the other row stays closed
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/design-open.png' }); }

  // a job's name opens its card window, from Today's rows and from Coming from Sold
  await page.locator('#dtodayBody .st-row').first().locator('.st-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  await page.locator('#dtodayBody .pt-box', { hasText: 'Coming from Sold' }).locator('.st-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[2]);
  await page.locator('#cardCloseBtn').click();
  // the row opened earlier is still open
  await expect(page.locator('#dtodayBody .st-row').first().locator('.dl-item')).toHaveCount(4);
});

test('areas: Lumber is a placeholder page until Dwight\'s program is ready', async ({ page }) => {
  await setup(page);
  await page.locator('#area-lumber').click();
  await expect(page.locator('#panel-lyard')).toHaveClass(/active/);
  await expect(page.locator('#area-lumber')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Lumber']);
  await expect(page.locator('#appNavPage')).toHaveText('Lumber');   // the page's name is the area's: once
  await expect(page.locator('#lyardBody')).toContainText('Dwight');
  await expect(page.locator('#lyardBody .ly-row')).toHaveCount(4);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/lumber.png' }); }
});

test('areas: no Lumber area without the APS pages', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#area-lumber')).toBeHidden();
});

test('areas: Panel Today ticks the Panel checklist without the shop pages; Deliver (its own area) lists the deliveries by week with the Deliver checklist', async ({ page }) => {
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
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(1);
  await expect(page.locator('#tab-ptoday')).toBeVisible();
  await expect(page.locator('#tab-pdeliver')).toBeHidden();   // Deliver is its own area now
  // with no Built page here, Panel opens on Today, with no feet boxes
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Today');
  await expect(page.locator('#ptodayBody .pt-top')).toHaveCount(0);
  // the job in Panel: late (Panel was due yesterday), no Built button
  const job = page.locator('#ptodayBody .st-row');
  await expect(job).toHaveCount(1);
  await expect(job.locator('.st-name')).toHaveText(names[0]);
  await expect(job.locator('.st-toggle')).toHaveText('Panel checklist 1 of 3');
  await expect(job.locator('small')).toHaveClass(/st-late/);
  await expect(job.locator('small')).toContainText('was due');
  await expect(job.locator('[data-built]')).toHaveCount(0);
  // coming from Cut: the cards in Cut
  await expect(page.locator('#ptodayBody')).toContainText('Coming from Cut');
  await expect(page.locator('#ptodayBody .pt-box', { hasText: 'Coming from Cut' }).locator('.st-name')).toHaveText(names[1]);
  await job.locator('.st-toggle').click();
  await page.locator('#ptodayBody .st-row .dl-item', { hasText: 'Interior walls built' }).locator('input').check();
  await expect(page.locator('#ptodayBody .st-row .st-toggle')).toHaveText('Panel checklist 2 of 3');
  expect(await page.evaluate(() => boardCards[0].checklists.panel.filter((i) => i.done).map((i) => i.id))).toEqual(['p1', 'p2']);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-today-board-only.png' }); }

  // the trucks the Bunk Organizer planned for the job delivering this week
  const jid = await page.evaluate(() => boardCards[0].jobId);
  await page.route('**/hub/built', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.action !== 'trucks') return route.fallback();
    route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify({ jobs: [{ projectId: 'p1', jobId: jid, plans: [{ project: 'X', floor: '1', label: '', trucks: 4, hand: false }] }] }) });
  });
  await expect(page.locator('#area-deliver')).toBeVisible();
  await page.locator('#area-deliver').click();
  await expect(page.locator('#area-deliver')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Deliver']);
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
  // a job's name opens its card window here too
  await week.locator('.pd-row .st-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0]);
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
});

// ---- Home: the path of a job; Home is not a page of Scheduling; Job Chat under the Jobs button;
// the TeamSync name goes Home; Deliver is its own area; the same words ----

// Design, Cut, Panel and Deliver stages with a job in each (Deliver: one this week, one whose day passed unticked).
const ALL_STAGES = [{ id: 'design', label: 'Design' }].concat(PANEL_STAGES);
const ALL_PLAN = [
  { job: 'job-1', column: 'design' },
  { job: 'job-2', column: 'cut', tasks: [['cut', 0, 1]] },
  { job: 'job-3', column: 'panel', tasks: [['panel', 0, 1], ['deliver', 0, 0]] },
  { job: 'job-4', column: 'deliver', tasks: [['deliver', -3, -3]] },
];
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// A realistic APS Board for Home: the seven steps plus two other columns, owners on most steps, the
// starter jobs renamed and spread over them (Billing holds more than five; Cut and Deliver each have a
// late job). plan rows: [name, column, tasks [[stage, start, finish]] (days from today), checklists].
const APS_COLUMNS = [
  { id: 'bid', label: 'Bid', checklistAssigneeOverride: 'karl' },
  { id: 'sold', label: 'Sold', checklistAssigneeOverride: 'karl' },
  { id: 'design', label: 'Design', checklistAssigneeOverride: 'karl', defaultChecklist: [{ id: 'd1', text: 'Walls drawn' }, { id: 'd2', text: 'Reviewed' }, { id: 'd3', text: 'Saw files made' }, { id: 'd4', text: 'Released to the shop' }] },
  { id: 'cut', label: 'Cut', checklistAssigneeOverride: 'dwight', defaultChecklist: [{ id: 'c1', text: 'Saw files loaded' }, { id: 'c2', text: 'All pieces cut' }] },
  { id: 'panel', label: 'Panel', checklistAssigneeOverride: 'reid', defaultChecklist: [{ id: 'p1', text: 'Exterior walls built' }, { id: 'p2', text: 'Interior walls built' }] },
  { id: 'deliver', label: 'Deliver', checklistAssigneeOverride: 'dwight', defaultChecklist: [{ id: 'v1', text: 'Delivered' }] },
  { id: 'billing', label: 'Billing' },
  { id: 'loose', label: 'Loose Lumber' },
  { id: 'incentive', label: 'Incentive' },
];
const done = (ids) => ids.map((id) => ({ id, text: id, done: true }));
const APS_PLAN = [
  ['Trailside Resort', 'bid', [['bid', -3, 4]]],
  ['Kuepers 2a', 'bid', [['bid', 1, 6]]],
  ['River Links', 'sold', [['cut', 9, 11]]],
  ['Modern Roots', 'design', [['cut', 8, 10]], { design: done(['d1', 'd2']) }],
  ['Chad Hendrickson', 'design', [['cut', 3, 5]], { design: done(['d1', 'd2', 'd3']) }],
  ['Highland', 'cut', [['cut', -2, 3]]],
  ['Sawatzke', 'cut', [['cut', -4, -1]]],
  ['Howard Lake', 'panel', [['panel', -2, 2], ['deliver', 5, 5]]],
  ['Dance Unit', 'deliver', [['deliver', 2, 2]]],
  ['Jim Weber', 'deliver', [['deliver', -5, -5]]],
  ['Kids Haven', 'billing'], ['Bald Eagle', 'billing'], ['Primrose', 'billing'], ['Weber Garage', 'billing'], ['Ostrom', 'billing'], ['Lakeview', 'billing'],
  ['Loose Lumber A', 'loose'], ['Loose Lumber B', 'loose'],
  ['Incentive 1', 'incentive'], ['Incentive 2', 'incentive'],
];
const ROSTER = [{ username: 'karl', displayName: 'Karl Hedrickson', isLead: true }, { username: 'dwight', displayName: 'Dwight Larson', isLead: true }, { username: 'reid', displayName: 'Reid Olson', isLead: true }];
// The saws' and the Built page's numbers for those jobs (job-6 Highland, job-7 Sawatzke, job-8 Howard Lake).
const APS_MOCK = {
  cut: { today: TODAY, saws: [], next: [], now: [{ projectId: 'p1', jobId: 'job-6', name: 'Highland', unit: '', pct: 31, start: '', finish: '', panel: '' }, { projectId: 'p1', jobId: 'job-7', name: 'Sawatzke', unit: '', pct: 60, start: '', finish: '', panel: '' }] },
  today: Object.assign({}, today, { now: [{ projectId: 'p1', jobId: 'job-8', name: 'Howard Lake', unit: '', pct: 41, start: '', finish: '', deliver: '', cut: 100 }], next: [] }),
};

async function apsBoard(page, { columns = APS_COLUMNS, plan = APS_PLAN } = {}) {
  return page.evaluate(([cols, rows, roster]) => {
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const add = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    cachedUserRoster = roster;
    BOARD_COLUMNS.splice(0, BOARD_COLUMNS.length, ...cols);
    const live = jobs.filter((j) => !j.archived);
    const out = {};
    rows.forEach(([name, column, tasks, checklists], i) => {
      const job = live[i];
      job.name = name;
      const card = boardCards.find((c) => c.jobId === job.id);
      card.title = name; card.column = column; card.manualColumn = column; card.manualColumnUntil = Date.now() + 3600000;
      card.checklists = checklists || {};
      (tasks || []).forEach(([col, a, b], k) => job.tasks.push({ id: 'ht' + i + k, name: col, columnId: col, start: add(a), finish: add(b), order: 20 + k }));
      out[name] = String(card.id);
    });
    renderAll();
    return out;
  }, [columns, plan, ROSTER]);
}
const steps = (page) => page.locator('#homePathBody .hp-step');
const step = (page, name) => steps(page).filter({ has: page.locator('.hp-name', { hasText: new RegExp('^' + name + '$') }) });
const scanHome = async (page) => {
  const AxeBuilder = require('@axe-core/playwright').default;
  return (await new AxeBuilder({ page }).include('#homePathBody').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', '));
};

test('home: the path of a job: the Board\'s steps in order, each numbered with its icon, a few words, its owner and its jobs', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await setup(page, { gate, mock: APS_MOCK });
  await apsBoard(page);
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  // the seven steps in Board order, numbered, each with its icon and a few words
  await expect(steps(page).locator('.hp-name')).toHaveText(['Bid', 'Sold', 'Design', 'Cut', 'Panel', 'Deliver', 'Billing']);
  await expect(steps(page).locator('.hp-num')).toHaveText(['1', '2', '3', '4', '5', '6', '7']);
  await expect(steps(page).locator('.hp-what')).toHaveText(['Price the job', 'Set up the job', 'Draw the walls', 'Cut the pieces', 'Build the walls', 'Truck it to the site', 'Send the invoice']);
  await expect(steps(page).locator('.hp-icon svg')).toHaveCount(7);
  // how many jobs, and who owns the step (first name only; none set on Billing)
  await expect(steps(page).locator('.hp-count')).toHaveText(['2 jobs', '1 job', '2 jobs', '2 jobs', '1 job', '2 jobs', '6 jobs']);
  await expect(step(page, 'Bid').locator('.hp-who')).toHaveText('Karl');
  await expect(step(page, 'Cut').locator('.hp-who')).toHaveText('Dwight');
  await expect(step(page, 'Panel').locator('.hp-who')).toHaveText('Reid');
  await expect(step(page, 'Billing').locator('.hp-who')).toHaveCount(0);
  // Design: the share of the Design checklist ticked, soonest Cut first
  const design = step(page, 'Design').locator('.hp-chip');
  await expect(design.locator('.hp-chip-name')).toHaveText(['Chad Hendrickson', 'Modern Roots']);
  await expect(design.locator('.hp-pct')).toHaveText(['75%', '50%']);
  // Cut: late before the saws answer (its Cut was due yesterday); the saws' percentages when they do
  const cut = step(page, 'Cut').locator('.hp-chip');
  await expect(cut.locator('.hp-chip-name')).toHaveText(['Sawatzke', 'Highland']);
  await expect(cut.nth(0).locator('.hp-late')).toHaveText('late');
  await expect(cut.locator('.hp-pct')).toHaveCount(0);
  release();
  await expect(cut.locator('.hp-pct')).toHaveText(['60%', '31%']);
  await expect(step(page, 'Panel').locator('.hp-pct')).toHaveText(['41%']);
  await expect(cut.nth(1).locator('.hp-late')).toHaveCount(0);
  // Deliver: the day passed unticked comes first, marked late; the other shows its delivery day
  const deliver = step(page, 'Deliver').locator('.hp-chip');
  await expect(deliver.locator('.hp-chip-name')).toHaveText(['Jim Weber', 'Dance Unit']);
  await expect(deliver.nth(0).locator('.hp-late')).toHaveText('late');
  await expect(deliver.nth(1).locator('.hp-day')).toHaveText(/\w{3}, \d+\/\d+/);
  // no sentences on chips: a name, then at most one picture and the late mark
  for (const chip of await page.locator('.hp-chip').all()) expect(await chip.locator('.hp-meter, .hp-day').count()).toBeLessThanOrEqual(1);
  // a step with more than five jobs shows five and "+ 1 more"
  await expect(step(page, 'Billing').locator('.hp-chip')).toHaveCount(5);
  await expect(step(page, 'Billing').locator('.hp-more')).toHaveText('+ 1 more');
  // the other Board columns that hold jobs: one quiet line under the path
  await expect(page.locator('#homePathBody .hp-also')).toHaveText('Also on the Board: Loose Lumber 2 · Incentive 2');
  // one row at 1366, left to right, with no sideways scroll
  const boxes = await steps(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right) }; }));
  expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].r);
  expect(boxes[6].r).toBeLessThanOrEqual(1366);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  // readable in both themes (axe, the same rules as tests/a11y.spec.js)
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-1366.png' }); }
  await page.evaluate(() => toggleDarkMode());
  await page.waitForTimeout(300);
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/home-1366-dark.png' });
  await page.evaluate(() => toggleDarkMode());
  // Home follows the Board: a job moved on the Board shows in its new step (renderAll)
  await page.evaluate(() => { const card = boardCards.find((c) => c.title === 'Kuepers 2a'); card.column = 'sold'; card.manualColumn = 'sold'; renderAll(); });
  await expect(step(page, 'Bid').locator('.hp-count')).toHaveText('1 job');
  await expect(step(page, 'Sold').locator('.hp-count')).toHaveText('2 jobs');
  // an empty step still shows, with its count and nothing else, so the path stays whole
  await page.evaluate(() => { const card = boardCards.find((c) => c.title === 'Howard Lake'); card.column = 'billing'; card.manualColumn = 'billing'; renderAll(); });
  await expect(step(page, 'Panel').locator('.hp-count')).toHaveText('0 jobs');
  await expect(step(page, 'Panel').locator('.hp-chip, .hp-more')).toHaveCount(0);
  await expect(steps(page)).toHaveCount(7);
});

test('home: a step opens its area or the Board, "+ N more" opens the step\'s page, a job opens its card and Home redraws after', async ({ page }) => {
  const asked = await setup(page, { mock: APS_MOCK });
  const cards = await apsBoard(page);
  // Design, Cut, Panel and Deliver open their area
  for (const [name, panel, area] of [['Design', 'dtoday', 'design'], ['Cut', 'ctoday', 'cut'], ['Deliver', 'pdeliver', 'deliver']]) {
    await page.locator('#brandHomeBtn').click();
    await step(page, name).locator('.hp-head').click();
    await expect(page.locator('#panel-' + panel)).toHaveClass(/active/);
    await expect(page.locator('#area-' + area)).toHaveClass(/active/);
  }
  // Bid opens the Board
  await page.locator('#brandHomeBtn').click();
  await expect(step(page, 'Bid').locator('.hp-head')).toHaveAttribute('title', 'Open the Board');
  await step(page, 'Bid').locator('.hp-head').click();
  await expect(page.locator('#panel-board')).toHaveClass(/active/);
  // "+ 1 more" on Billing opens the Board too
  await page.locator('#brandHomeBtn').click();
  await step(page, 'Billing').locator('.hp-more').click();
  await expect(page.locator('#panel-board')).toHaveClass(/active/);
  // the "Also on the Board" line opens the Board
  await page.locator('#brandHomeBtn').click();
  await page.locator('#homePathBody .hp-also').click();
  await expect(page.locator('#panel-board')).toHaveClass(/active/);
  // each time Home is shown, the saws' numbers are asked again
  const before = asked.filter((b) => b.action === 'cut').length;
  await page.locator('#brandHomeBtn').click();
  await expect.poll(() => asked.filter((b) => b.action === 'cut').length).toBeGreaterThan(before);
  // a job opens its card window; moved to another stage there, Home shows it in its new step
  await step(page, 'Bid').locator('.hp-chip', { hasText: 'Trailside Resort' }).click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue('Trailside Resort');
  await page.evaluate((id) => { const c = boardCards.find((x) => String(x.id) === id); c.column = 'sold'; c.manualColumn = 'sold'; }, cards['Trailside Resort']);
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(step(page, 'Sold').locator('.hp-chip-name')).toContainText(['Trailside Resort']);
  await expect(step(page, 'Bid').locator('.hp-count')).toHaveText('1 job');
});

test('home: on a Board that is not APS\'s, every column is a step with a plain icon and no words', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(steps(page).locator('.hp-name')).toHaveText(['Bid', 'Scheduled', 'Active', 'Complete', 'Invoiced']);
  await expect(steps(page).locator('.hp-num')).toHaveText(['1', '2', '3', '4', '5']);
  await expect(steps(page).locator('.hp-what')).toHaveCount(0);
  await expect(steps(page).locator('.hp-plain-icon')).toHaveCount(5);
  await expect(page.locator('#homePathBody .hp-also')).toHaveCount(0);
  // the counts add up to the Board's cards
  const counts = await steps(page).locator('.hp-count b').allTextContents();
  const total = await page.evaluate(() => boardCards.filter((c) => { const f = findJob(c.jobId); return f && !f.job.archived && isJobVisibleToMe(f.job) && BOARD_COLUMNS.some((col) => col.id === c.column); }).length);
  expect(counts.reduce((a, b) => a + Number(b), 0)).toBe(total);
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-default-board.png' }); }
});

test('home: the path uses a wide screen, and stacks top to bottom on a phone with no sideways scroll', async ({ page }) => {
  await setup(page, { width: 1920, height: 1080, mock: APS_MOCK });
  await apsBoard(page);
  const row = async () => steps(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) }; }));
  let boxes = await row();
  expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
  expect(Math.max(...boxes.map((b) => b.w)) - Math.min(...boxes.map((b) => b.w))).toBeLessThanOrEqual(2);   // even steps
  await expect(step(page, 'Cut').locator('.hp-pct')).toHaveText(['60%', '31%']);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-1920.png' }); }
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => setMobileView('home'));
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  boxes = await row();
  for (let i = 1; i < boxes.length; i++) { expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].y); expect(boxes[i].x).toBe(boxes[0].x); }
  for (const b of boxes) expect(b.x + b.w).toBeLessThanOrEqual(390);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  // the arrow between steps points down
  const arrow = await steps(page).first().evaluate((el) => { const a = getComputedStyle(el, '::after'); return { top: a.borderTopWidth, left: a.borderLeftWidth }; });
  expect(arrow.top).toBe('8px');
  // Home stays reachable from the logo; Scheduling's strip has no Home tab
  await expect(page.locator('#brandHomeBtn')).toBeVisible();
  await expect(page.locator('#tab-home')).toHaveCount(0);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-phone.png' }); await page.screenshot({ path: SHOTS + '/home-phone-full.png', fullPage: true }); }
  // a step on a phone opens its area
  await step(page, 'Panel').locator('.hp-head').click();
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'ptoday');
});

test('home: not a page of Scheduling: no area is lit, the column holds only Jobs and Job Chat; Scheduling opens My Checklist or the page used last', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#tab-home')).toHaveCount(0);
  await expect(page.locator('#appNavPage')).toHaveText('Home');
  await expect(page.locator('#areaRail .area-btn.active')).toHaveCount(0);
  await expect(page.locator('#areaRail [aria-current]')).toHaveCount(0);
  await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(0);
  await expect(page.locator('#jobRailToggleBtn')).toBeVisible();
  await expect(page.locator('#jobChatToggleBtn')).toBeVisible();
  // Scheduling opens its first page, My Checklist, with its five pages in the column
  await page.locator('#area-sched').click();
  await expect(page.locator('#panel-checklist')).toHaveClass(/active/);
  await expect(page.locator('#area-sched')).toHaveClass(/active/);
  expect(await page.locator('#appNavNotch .nav-tab:visible').evaluateAll((els) => els.map((e) => e.title))).toEqual(['My Checklist', 'Calendar', 'Gantt Chart', 'Board', 'Reports']);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/sched-column.png', clip: { x: 0, y: 0, width: 420, height: 460 } }); }
  // re-clicking the page you are on goes Home
  await page.locator('#tab-checklist').click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  // Scheduling brings back the page used last there
  await page.locator('#area-sched').click();
  await page.locator('#tab-gantt').click();
  await page.locator('#brandHomeBtn').click();
  await expect(page.locator('#areaRail .area-btn.active')).toHaveCount(0);
  await page.locator('#area-sched').click();
  await expect(page.locator('#panel-gantt')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Gantt Chart');
});

test('home: TeamSync opens on Home when Scheduling or Home was used last', async ({ page }) => {
  await setup(page, { before: () => localStorage.setItem('teamsync_area_v1', 'sched') });
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#areaRail .area-btn.active')).toHaveCount(0);
});

test('job chat: its button sits under the Jobs button on every area and on Home; it opens the rail the same way, never with the job list', async ({ page }) => {
  await setup(page, { bunks: true, mock: APS_MOCK });
  await apsBoard(page);
  const chat = page.locator('#jobChatToggleBtn');
  await expect(chat).toHaveAccessibleName('Job Chat');
  await expect(chat).toHaveAttribute('title', 'Job Chat');
  const under = async () => {
    const m = await page.locator('#jobRailToggleBtn').boundingBox();
    const c = await chat.boundingBox();
    const t = await page.locator('#appNavNotch').boundingBox();
    expect(Math.abs(c.x - m.x)).toBeLessThan(1);
    expect(c.y).toBeGreaterThan(m.y + m.height - 1);
    expect(c.y - (m.y + m.height)).toBeLessThan(12);
    expect(t.y).toBeGreaterThan(c.y + c.height - 1);   // the page icons sit under it
  };
  await under();
  for (const area of ['sched', 'design', 'cut', 'panel', 'deliver', 'lumber']) {
    await page.locator('#area-' + area).click();
    await expect(chat).toBeVisible();
    await under();
  }
  await page.locator('#brandHomeBtn').click();
  // opens the left rail with the chat in place of the job list
  await chat.click();
  await expect(page.locator('body')).toHaveClass(/job-rail-open/);
  await expect(page.locator('#jobChatPane')).toBeVisible();
  await expect(page.locator('#jobList')).toBeHidden();
  await expect(chat).toHaveAttribute('aria-expanded', 'true');
  await expect(chat).toHaveClass(/active/);
  const rail = await page.locator('#jobRail').boundingBox();
  expect(rail.width).toBeGreaterThan(300);
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: SHOTS + '/job-chat-open.png' }); }
  // the Jobs button swaps the chat for the job list: never both
  await page.locator('#jobRailToggleBtn').click();
  await expect(page.locator('#jobChatPane')).toBeHidden();
  await expect(page.locator('#jobList')).toBeVisible();
  await expect(chat).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#jobRailToggleBtn')).toHaveAttribute('aria-expanded', 'true');
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: SHOTS + '/jobs-open.png' }); }
  await chat.click();
  await expect(page.locator('#jobChatPane')).toBeVisible();
  await expect(page.locator('#jobList')).toBeHidden();
  await expect(page.locator('#jobRailToggleBtn')).toHaveAttribute('aria-expanded', 'false');
  // pressing the open one's button closes the rail
  await chat.click();
  await expect(page.locator('body')).not.toHaveClass(/job-rail-open/);
  await expect(page.locator('#jobChatPane')).toBeHidden();
  await page.locator('#jobRailToggleBtn').click();
  await page.locator('#jobRailToggleBtn').click();
  await expect(page.locator('body')).not.toHaveClass(/job-rail-open/);
  // posting a message
  await page.evaluate(() => localStorage.setItem('gantt_display_name_v1', 'Test Admin'));
  await chat.click();
  await page.locator('#jobChatJobPicker').selectOption({ label: 'Howard Lake' });
  await page.locator('#jobChatInput').fill('Panels for F3 are on the truck');
  await page.locator('#jobChatInput').press('Enter');
  await expect(page.locator('#jobChatList .job-comment-item').first()).toContainText('Panels for F3 are on the truck');
  await expect(page.locator('#jobChatList .job-comment-item').first()).toContainText('Howard Lake');
  await expect(page.locator('#jobChatInput')).toHaveValue('');
  expect(await page.evaluate(() => jobs.find((j) => j.name === 'Howard Lake').comments.slice(-1)[0].text)).toBe('Panels for F3 are on the truck');
});

test('job chat: a viewer reads it but cannot post', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await seedSession(page, { role: 'viewer' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.locator('#jobChatToggleBtn').click();
  await expect(page.locator('#jobChatPane')).toBeVisible();
  await expect(page.locator('#jobChatInput')).toBeDisabled();
  await expect(page.locator('#jobChatPostBtn')).toBeDisabled();
});

test('job chat on a phone: its own view beside Jobs, the same way the job list is', async ({ page }) => {
  await setup(page, { width: 390, height: 780, mock: APS_MOCK });
  await apsBoard(page);
  await page.evaluate(() => { jobs[0].comments = [{ id: 'm1', author: 'Karl', text: 'Bid sent', when: Date.now() }]; });
  await expect(page.locator('#jobChatToggleBtn')).toBeHidden();
  await expect(page.locator('#tab-jobchat')).toBeVisible();
  await expect(page.locator('#tab-jobchat')).toHaveAccessibleName('Job Chat');
  await page.locator('#tab-jobchat').click();
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'jobchat');
  await expect(page.locator('#jobChatPane')).toBeVisible();
  await expect(page.locator('#jobChatList')).toContainText('Bid sent');
  await expect(page.locator('#jobList')).toBeHidden();
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/job-chat-phone.png' }); }
  // Jobs shows the job list again, without the chat; Job Chat is there on every area
  await page.locator('#tab-jobs').click();
  await expect(page.locator('#jobList')).toBeVisible();
  await expect(page.locator('#jobChatPane')).toBeHidden();
  await page.locator('#area-cut').click();
  await expect(page.locator('#tab-jobchat')).toBeVisible();
});

test('tour and help: the tour walks to the end on Scheduling (Job Chat and the TeamSync name included); Help tells what Home and Job Chat are', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  // the slides say what Home is now
  await page.evaluate(() => openTutorialSlides());
  await page.evaluate(() => tutorialSlideNext());
  await expect(page.locator('#onbTutTitle')).toHaveText('Home — the path of a job');
  await page.evaluate(() => closeTutorialSlides(false));
  // the spotlight tour: every step finds its button, through to Done
  await page.evaluate(() => openCoachmarkTour());
  await expect(page.locator('#onbCmDim')).toHaveClass(/show/);
  await expect(page.locator('#panel-checklist')).toHaveClass(/active/);
  const titles = [];
  for (let i = 0; i < 20; i++) {
    titles.push(await page.locator('#onbCmTitle').textContent());
    const next = page.locator('#onbCmNext');
    const last = (await next.textContent()) === 'Done';
    await next.click();
    if (last) break;
  }
  await expect(page.locator('#onbCmDim')).not.toHaveClass(/show/);
  expect(titles).toEqual(['Notifications', 'Help', 'Settings', 'Your account', 'Jobs list', 'My Checklist', 'Calendar tab', 'Gantt Chart tab', 'Board tab', 'Job Chat', 'Home']);
  // Help on Home opens the Home section; Job Chat has its own
  await page.locator('#brandHomeBtn').click();
  await page.locator('#helpBtn').click();
  await expect(page.locator('#helpPanel .help-section[open] summary')).toHaveText('Home');
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('path of a job');
  await expect(page.locator('#helpPanel')).not.toContainText('widget');
  await expect(page.locator('#helpPanel .help-section[data-section="chat"] summary')).toHaveText('Job Chat');
});

test('header: the TeamSync name goes to Home from any area, looking as it did', async ({ page }) => {
  await setup(page);
  await stages(page, ALL_STAGES, ALL_PLAN);
  const brand = page.locator('#brandHomeBtn');
  await expect(brand).toHaveAccessibleName('TeamSync, go to Home');
  expect(Math.round((await brand.boundingBox()).height)).toBe(28);
  expect(await brand.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');
  await page.locator('#area-cut').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await brand.click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#areaRail .area-btn.active')).toHaveCount(0);
  await expect(page.locator('#appNavPage')).toHaveText('Home');
  await page.locator('#area-sched').click();
  await page.locator('#tab-calendar').click();
  await brand.click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await brand.click();   // already Home: stays Home
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
});

test('header: six areas fit at 1366 and at 1000 wide; Deliver is its own area with the Deliver page; Panel no longer lists it', async ({ page }) => {
  await setup(page, { bunks: true });
  await expect(page.locator('#area-deliver')).toBeHidden();   // no Deliver stage yet
  await stages(page, ALL_STAGES, ALL_PLAN);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveText(['Scheduling', 'Design', 'Cut', 'Panel', 'Deliver', 'Lumber']);
  const fits = () => page.evaluate(() => {
    const rail = document.getElementById('areaRail').getBoundingClientRect();
    const right = document.querySelector('.app-nav-right').getBoundingClientRect();
    return Array.from(document.querySelectorAll('#areaRail .area-btn:not([hidden])')).every((b) => { const r = b.getBoundingClientRect(); return r.left >= rail.left - 1 && r.right <= rail.right + 1 && r.right <= right.left; });
  });
  expect(await fits()).toBe(true);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/header-1366.png', clip: { x: 0, y: 0, width: 1366, height: 120 } }); }
  await page.locator('#area-deliver').click();
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Deliver']);
  await expect(page.locator('#appNavPage')).toHaveText('Deliver');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/deliver-area.png' }); }
  await page.locator('#area-panel').click();
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Today', 'Built', 'Bunk Organizer']);
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Today');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/page-name-panel-today.png', clip: { x: 0, y: 0, width: 1366, height: 160 } }); }
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.waitForTimeout(200);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/header-1000.png', clip: { x: 0, y: 0, width: 1000, height: 120 } });
  expect(await fits()).toBe(true);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  // the area buttons stay where they were whatever page is open
  const x = async () => (await page.locator('#area-lumber').boundingBox()).x;
  const lumberX = await x();
  await page.locator('#tab-bunks').click();
  await expect(page.locator('#appNavPage')).toHaveText('Panel · Bunk Organizer');
  expect(await x()).toBe(lumberX);
  await page.locator('#area-sched').click();
  expect(await x()).toBe(lumberX);
});

test('areas on a phone: the strip holds six areas and the page does not scroll sideways', async ({ page }) => {
  await setup(page, { width: 390, height: 780 });
  await stages(page, ALL_STAGES, ALL_PLAN);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveCount(6);
  await page.locator('#area-deliver').scrollIntoViewIfNeeded();
  await page.locator('#area-deliver').click();
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'pdeliver');
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/phone-deliver.png' }); }
});

test('words: the Checklist page is "My Checklist" everywhere it is named', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#tab-checklist')).toHaveAttribute('title', 'My Checklist');
  await expect(page.locator('#tab-checklist')).toHaveAccessibleName('My Checklist');
  await page.locator('#tab-checklist').click();
  await expect(page.locator('#appNavPage')).toHaveText('My Checklist');
  await page.locator('#tab-calendar').click();
  await expect(page.locator('#appNavPage')).toHaveText('Calendar');   // Scheduling's pages stay plain
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/page-name-calendar.png', clip: { x: 0, y: 0, width: 1366, height: 160 } }); }
  await page.locator('#helpBtn').click();
  await expect(page.locator('#helpPanel')).toContainText('My Checklist');
});

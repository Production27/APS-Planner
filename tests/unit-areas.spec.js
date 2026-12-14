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

async function setup(page, { built = true, bunks = false, width = 1366, height = 800, before, mock = {}, gate, user = 'testadmin' } = {}) {
  await page.setViewportSize({ width, height });
  await seedSession(page, { role: 'admin', username: user });
  await mockRoomWebSocket(page);
  await page.addInitScript((u) => localStorage.setItem('gantt_tutorial_state_v1_' + u, JSON.stringify({ neverShow: true })), user);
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

// ---- Home: how a job runs at APS; Home is not a page of Scheduling; Job Chat under the Jobs button;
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

// A realistic APS Board: the seven steps with their real standard checklists and owners, plus two other
// columns, and the starter jobs renamed and spread over them. plan rows: [name, column, tasks [[stage,
// start, finish]] (days from today), checklists].
const list = (prefix, texts) => texts.map((text, i) => ({ id: prefix + (i + 1), text }));
const BID_LIST = ['Plans in the Bidding folder', 'Takeoff (wall feet)', 'Material takeoff', 'Hours and price', 'Proposal made', 'Karl approved the price', 'Proposal sent to the customer'];
const SOLD_LIST = ['P.O. number assigned', 'Job folder named with the P.O.', 'Bid hours in TeamSync', 'DWG of the plans', 'Documents folder made', 'Submittals list made'];
const DESIGN_LIST = ['Submittals in', 'Headers sized before design', 'Vertex design (import)', 'Panel review', 'Headers checked', 'Elevation sheets', 'Bunks and trucks planned', 'Karl released it to the shop'];
const APS_COLUMNS = [
  { id: 'bid', label: 'Bid', checklistAssigneeOverride: 'karl', defaultChecklist: list('b', BID_LIST) },
  { id: 'sold', label: 'Sold', checklistAssigneeOverride: 'karl', defaultChecklist: list('s', SOLD_LIST) },
  { id: 'design', label: 'Design', checklistAssigneeOverride: 'karl', defaultChecklist: list('d', DESIGN_LIST) },
  { id: 'cut', label: 'Cut', checklistAssigneeOverride: 'dwight', defaultChecklist: list('c', ['EHX', 'Lumber on hand', 'Cut done']) },
  { id: 'panel', label: 'Panel', checklistAssigneeOverride: 'reid', defaultChecklist: list('p', ['Exterior walls built', 'Interior walls built', 'Bunks stacked and labeled']) },
  { id: 'deliver', label: 'Deliver', checklistAssigneeOverride: 'dwight', defaultChecklist: list('v', ['Trucks planned', 'Delivery ticket made', 'Delivered']) },
  { id: 'billing', label: 'Billing', checklistAssigneeOverride: 'karl', defaultChecklist: list('i', ['Real hours checked against the bid', 'Invoice sent']) },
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
    if (document.activeElement) document.activeElement.blur();
    renderAll();
    return out;
  }, [columns, plan, ROSTER]);
}
const stations = (page) => page.locator('#homeGuideBody .hg-stn');
const station = (page, name) => stations(page).filter({ has: page.locator('.hg-stn-name', { hasText: new RegExp('^' + name + '$') }) });
const panel = (page) => page.locator('#homeGuideBody .hg-panel');
const buttons = (page) => panel(page).locator('.hg-btns .hg-btn');
const items = (page) => panel(page).locator('.hg-list li');
const facts = (page) => panel(page).locator('.hg-facts > div');
const say = (page, id) => page.locator('#hg-say-' + id);
const redraw = (page) => page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); renderAll(); });
const scanHome = async (page) => {
  const AxeBuilder = require('@axe-core/playwright').default;
  return (await new AxeBuilder({ page }).include('#homeGuideBody').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', '));
};
// Copy goes through navigator.clipboard.writeText; this keeps what it was given (or refuses, to try the fallback).
const catchClipboard = (page, refuse = false) => page.evaluate((no) => {
  window.__copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied.push(t); return no ? Promise.reject(new Error('no')) : Promise.resolve(); } } });
}, refuse);
const copied = (page) => page.evaluate(() => window.__copied);
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width) }; });

test('home: how a job runs at APS: the steps in Board order on one track, numbered, with their owners; the picked step\'s guide; no jobs listed', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Home');
  await expect(page.locator('#homeGuideBody .hg-lead h2')).toHaveText('How a job runs at APS');
  await expect(page.locator('#homeGuideBody .hg-lead span')).toHaveText('Seven steps, bid to billing. Pick one.');
  // the seven steps in Board order (Loose Lumber and Incentive are not steps), numbered, icon, owner
  await expect(page.locator('#homeGuideBody [role="tablist"]')).toHaveAttribute('aria-label', 'Steps of a job');
  await expect(stations(page).locator('.hg-stn-name')).toHaveText(['Bid', 'Sold', 'Design', 'Cut', 'Panel', 'Deliver', 'Billing']);
  await expect(stations(page).locator('.hg-n')).toHaveText(['1', '2', '3', '4', '5', '6', '7']);
  await expect(stations(page).locator('.hg-dot svg')).toHaveCount(7);
  await expect(stations(page).locator('.hg-stn-who')).toHaveText([', Karl', ', Karl', ', Karl', ', Dwight', ', Reid', ', Dwight', ', Karl']);
  // nobody signed in owns a step here: the first step is picked
  await expect(station(page, 'Bid')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#homeGuideBody [aria-selected="true"]')).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute('role', 'tabpanel');
  await expect(panel(page)).toHaveAttribute('aria-labelledby', await station(page, 'Bid').getAttribute('id'));
  // the guide: step, name, one line, buttons, the three facts
  await expect(panel(page).locator('.hg-eyebrow')).toHaveText('Step 1 of 7');
  await expect(panel(page).locator('.hg-title')).toHaveText('Bid');
  await expect(panel(page).locator('.hg-line')).toHaveText('Price the job and send the customer a proposal.');
  await expect(buttons(page)).toHaveText(['Bid a new job', 'Jobs in Bid (2)']);
  await expect(buttons(page).first()).not.toHaveClass(/hg-btn-ghost/);
  await expect(buttons(page).nth(1)).toHaveClass(/hg-btn-ghost/);
  await expect(facts(page).locator('dt')).toHaveText(['Owner', 'Starts when', 'Done when']);
  await expect(facts(page).locator('dd')).toHaveText(['Karl', 'Plans come in from a customer', 'The customer says yes, then it moves to Sold']);
  // what happens, in order: the Bid column's own checklist, with guidance and who does it
  await expect(panel(page).locator('.hg-cap').first()).toHaveText('What happens, in order');
  await expect(items(page).locator('b')).toHaveText(BID_LIST);
  await expect(items(page).first().locator('small')).toHaveText('A job folder is made and the plan set goes in it.');
  await expect(items(page).nth(5).locator('small')).toHaveText('You look it over and say yes or change it.');
  await expect(items(page).locator('.hg-who')).toHaveText(['Claude', 'Claude', 'Claude', 'Claude', 'Claude', 'Karl', 'Karl']);
  await expect(items(page).first().locator('.hg-who')).toHaveClass(/hg-who-claude/);
  // no jobs on Home: no names, no chips; the only trace is the count on a button
  for (const name of ['Trailside Resort', 'Howard Lake', 'Kids Haven']) await expect(page.locator('#homeGuideBody')).not.toContainText(name);
  await expect(page.locator('#homeGuideBody [data-open-card]')).toHaveCount(0);   // no job cards to open from Home
  // 1366: the track in one row, the guide in two columns, no sideways scroll
  const boxes = await stations(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right) }; }));
  expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThanOrEqual(boxes[i - 1].r);
  expect(boxes[6].r).toBeLessThanOrEqual(1366);
  const what = await box(panel(page).locator('.hg-what'));
  const how = await box(panel(page).locator('.hg-how'));
  expect(how.x).toBeGreaterThan(what.r);
  expect(Math.abs(how.y - what.y)).toBeLessThan(4);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  // readable in both themes (axe, the same rules as tests/a11y.spec.js)
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-bid.png' }); }
  await page.evaluate(() => toggleDarkMode());
  await page.waitForTimeout(300);
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/home-bid-dark.png' });
  await page.evaluate(() => toggleDarkMode());
});

test('home: a step is picked by a click or the arrow keys (a tablist); each step\'s facts and checklist', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await station(page, 'Design').click();
  await expect(station(page, 'Design')).toHaveAttribute('aria-selected', 'true');
  await expect(station(page, 'Bid')).toHaveAttribute('aria-selected', 'false');
  await expect(station(page, 'Design')).toHaveAttribute('tabindex', '0');
  await expect(station(page, 'Bid')).toHaveAttribute('tabindex', '-1');
  await expect(panel(page)).toHaveAttribute('aria-labelledby', 'hg-tab-2');
  await expect(panel(page).locator('.hg-eyebrow')).toHaveText('Step 3 of 7');
  await expect(panel(page).locator('.hg-title')).toHaveText('Design');
  await expect(panel(page).locator('.hg-line')).toHaveText('Draw the walls, check them, and release them to the shop.');
  await expect(facts(page).locator('dd')).toHaveText(['Karl', 'Submittals are in', 'You release it to the shop, then it moves to Cut']);
  await expect(items(page).locator('b')).toHaveText(DESIGN_LIST);
  await expect(items(page).locator('.hg-who')).toHaveText(['Claude', 'Runs by itself', 'Karl', 'Claude', 'Runs by itself', 'Claude', 'Claude', 'Karl']);
  await expect(items(page).nth(1).locator('.hg-who')).toHaveClass(/hg-who-auto/);
  await expect(items(page).nth(7).locator('small')).toHaveText('Nothing is cut until you say so.');
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-design.png' }); }
  // the arrow keys move along the track, and the focus with it
  await expect(station(page, 'Design')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(station(page, 'Cut')).toHaveAttribute('aria-selected', 'true');
  await expect(station(page, 'Cut')).toBeFocused();
  await expect(panel(page).locator('.hg-title')).toHaveText('Cut');
  await expect(facts(page).locator('dd')).toHaveText(['Dwight', 'Design is released', 'All pieces are cut, then it moves to Panel']);
  await expect(items(page).locator('b')).toHaveText(['EHX', 'Lumber on hand', 'Cut done']);
  await expect(items(page).locator('.hg-who')).toHaveText(['Dwight', 'Dwight', 'Dwight']);
  await expect(items(page).first().locator('small')).toHaveText('The saw files are loaded.');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(station(page, 'Sold')).toHaveAttribute('aria-selected', 'true');
  await expect(station(page, 'Sold')).toBeFocused();
  await expect(items(page).locator('b')).toHaveText(SOLD_LIST);
  await expect(items(page).locator('.hg-who')).toHaveText(SOLD_LIST.map(() => 'Claude'));
  await expect(facts(page).locator('dd').nth(2)).toHaveText('Submittals are in, then it moves to Design');
  await page.keyboard.press('End');
  await expect(station(page, 'Billing')).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).locator('.hg-line')).toHaveText('Check the hours against the bid and send the invoice.');
  await expect(facts(page).locator('dd').nth(2)).toHaveText('The invoice is sent');   // the last step moves nowhere
  await expect(items(page).locator('.hg-who')).toHaveText(['Claude', 'Karl']);
  await expect(items(page).nth(1).locator('small')).toHaveText('Bludorn Builders jobs skip this.');
  await page.keyboard.press('ArrowRight');   // round to the first
  await expect(station(page, 'Bid')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(station(page, 'Bid')).toBeFocused();
  // Panel and Deliver
  await station(page, 'Panel').click();
  await expect(items(page).locator('.hg-who')).toHaveText(['Reid', 'Reid', 'Reid']);
  await expect(items(page).first().locator('small')).toHaveText('Tap each panel on the Built page as it is done.');
  await expect(buttons(page)).toHaveText(['Mark panels built', 'Open Panel']);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-panel.png' }); }
  await station(page, 'Deliver').click();
  await expect(facts(page).locator('dd')).toHaveText(['Dwight', 'Bunks are ready', 'The last truck is delivered, then it moves to Billing']);
  await expect(items(page).locator('small')).toHaveText(['Which bunks ride on which truck.', 'One per truck.', 'Tick it the day it lands.']);
  // the step picked stays picked while TeamSync is open
  await page.locator('#area-sched').click();
  await page.locator('#brandHomeBtn').click();
  await expect(station(page, 'Deliver')).toHaveAttribute('aria-selected', 'true');
});

for (const [user, want] of [['reid', 'Panel'], ['dwight', 'Cut']]) {
  test('home: opens on the first step ' + user + ' owns', async ({ page }) => {
    await setup(page, { mock: APS_MOCK, user });
    await apsBoard(page);
    await expect(station(page, want)).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page).locator('.hg-title')).toHaveText(want);
  });
}

test('home: the checklist is the Board column\'s own: an edit shows; an item APS does not know shows plainly with the column\'s assignee', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  // a new item on Cut's checklist, and Bid's "Panel review"-style item renamed: no guidance, never "Claude"
  await page.evaluate(() => {
    const col = (id) => BOARD_COLUMNS.find((c) => c.id === id);
    col('cut').defaultChecklist.push({ id: 'c9', text: 'Sweep the saw room' });
    col('bid').defaultChecklist.splice(1, 0, { id: 'b9', text: 'Call the customer' });
    col('design').defaultChecklist.find((d) => d.id === 'd4').text = 'Panel review by hand';
    col('panel').checklistAssignOnly = ['p1', 'p3'];
  });
  await redraw(page);
  await expect(items(page).locator('b')).toHaveText([BID_LIST[0], 'Call the customer'].concat(BID_LIST.slice(1)));
  const call = items(page).nth(1);
  await expect(call.locator('small')).toHaveCount(0);
  await expect(call.locator('.hg-who')).toHaveText('Karl');
  await expect(call.locator('.hg-who')).not.toHaveClass(/hg-who-claude|hg-who-auto|hg-who-karl/);
  await station(page, 'Cut').click();
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).nth(3).locator('b')).toHaveText('Sweep the saw room');
  await expect(items(page).nth(3).locator('small')).toHaveCount(0);
  await expect(items(page).nth(3).locator('.hg-who')).toHaveText('Dwight');
  await station(page, 'Design').click();
  await expect(items(page).nth(3).locator('b')).toHaveText('Panel review by hand');
  await expect(items(page).nth(3).locator('small')).toHaveCount(0);
  await expect(items(page).nth(3).locator('.hg-who')).toHaveText('Karl');
  // case and spaces do not matter for the known items
  await page.evaluate(() => { BOARD_COLUMNS.find((c) => c.id === 'design').defaultChecklist.find((d) => d.id === 'd6').text = '  ELEVATION sheets '; });
  await redraw(page);
  await expect(items(page).nth(5).locator('.hg-who')).toHaveText('Claude');
  // Panel sends its checklist to Reid for two items only: the other shows nobody
  await station(page, 'Panel').click();
  await expect(items(page).nth(0).locator('.hg-who')).toHaveText('Reid');
  await expect(items(page).nth(1).locator('.hg-who')).toHaveCount(0);
  await expect(items(page).nth(2).locator('.hg-who')).toHaveText('Reid');
  // a step with nobody set: no owner on the track or in the facts; its known people still show
  await page.evaluate(() => { BOARD_COLUMNS.find((c) => c.id === 'billing').checklistAssigneeOverride = ''; });
  await station(page, 'Billing').click();
  await expect(station(page, 'Billing').locator('.hg-stn-who')).toHaveText('');
  await expect(facts(page).locator('dt')).toHaveText(['Starts when', 'Done when']);
  await expect(items(page).locator('.hg-who')).toHaveText(['Claude', 'Karl']);
  // a step with no checklist says how to set one
  await page.evaluate(() => { BOARD_COLUMNS.find((c) => c.id === 'billing').defaultChecklist = []; });
  await redraw(page);
  await expect(items(page)).toHaveCount(0);
  await expect(panel(page).locator('.hg-how')).toContainText('No checklist for this step yet.');
});

test('home: each button opens its page; the counts are the visible Board cards; a button whose page is not here does not show', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, bunks: true });
  await apsBoard(page);
  const go = async (step, label, panelId, area) => {
    await page.locator('#brandHomeBtn').click();
    await station(page, step).click();
    await buttons(page).filter({ hasText: label }).click();
    await expect(page.locator('#panel-' + panelId)).toHaveClass(/active/);
    if (area) await expect(page.locator('#area-' + area)).toHaveClass(/active/);
  };
  // (an area opens on the page used last there, so each "Open" comes before another page of its area)
  await go('Panel', 'Open Panel', 'ptoday', 'panel');
  await go('Panel', 'Mark panels built', 'built', 'panel');
  await go('Design', 'Open Design', 'dtoday', 'design');
  await go('Design', 'Bunk Organizer', 'bunks', 'panel');
  await go('Cut', 'Open Cut', 'ctoday', 'cut');
  await go('Cut', 'See the saws', 'csaws', 'cut');
  await go('Deliver', "This week's deliveries", 'pdeliver', 'deliver');
  await go('Deliver', 'Plan trucks', 'bunks', 'panel');
  // the Board, at that step's column
  await go('Billing', 'Jobs to invoice (6)', 'board', 'sched');
  await expect(page.locator('.board-column[data-column="billing"]')).toBeInViewport();
  await go('Sold', 'Jobs in Sold (1)', 'board', 'sched');
  await go('Bid', 'Jobs in Bid (2)', 'board', 'sched');
  // the counts follow the Board: a job moved, a job archived
  await page.locator('#brandHomeBtn').click();
  await page.evaluate(() => { const c = boardCards.find((x) => x.title === 'Kuepers 2a'); c.column = 'sold'; c.manualColumn = 'sold'; });
  await redraw(page);
  await expect(buttons(page)).toHaveText(['Bid a new job', 'Jobs in Bid (1)']);
  await page.evaluate(() => { jobs.find((j) => j.name === 'Trailside Resort').archived = true; });
  await redraw(page);
  await expect(buttons(page)).toHaveText(['Bid a new job', 'Jobs in Bid (0)']);
  await station(page, 'Sold').click();
  await expect(buttons(page)).toHaveText(['Mark a job sold', 'Jobs in Sold (2)']);
});

test('home: without the Bunk Organizer or the shop pages, their buttons do not show', async ({ page }) => {
  await setup(page, { built: false });
  await apsBoard(page);
  await expect(page.locator('#tab-bunks')).toBeHidden();
  await station(page, 'Design').click();
  await expect(buttons(page)).toHaveText(['Open Design']);
  await station(page, 'Cut').click();
  await expect(buttons(page)).toHaveText(['Open Cut']);
  await station(page, 'Panel').click();
  await expect(buttons(page)).toHaveText(['Open Panel']);
  await expect(buttons(page).first()).not.toHaveClass(/hg-btn-ghost/);   // the first shown is the main one
  await station(page, 'Deliver').click();
  await expect(buttons(page)).toHaveText(["This week's deliveries"]);
});

test('home: "Bid a new job" explains what to tell Claude: the fields build the words, blanks show, Copy puts the exact words on the clipboard', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await catchClipboard(page);
  const open = buttons(page).filter({ hasText: 'Bid a new job' });
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  const walk = page.locator('#hg-walk');
  await expect(walk).toBeVisible();
  await expect(buttons(page).filter({ hasText: 'Bid a new job' })).toHaveAttribute('aria-expanded', 'true');
  await expect(walk.locator('h4')).toHaveText('Bid a new job · what to tell Claude');
  await expect(walk.locator('.hg-card-cap')).toHaveText(['1 · Have ready', '2 · Tell Claude', '3 · What Claude does next', '4 · Your part']);
  await expect(walk.locator('.hg-ready p')).toHaveText('The plan set (PDF) saved on the office computer, the job name and the customer.');
  await expect(walk.locator('input[type="file"]')).toHaveCount(0);   // nothing is dropped in or made here
  await expect(page.locator('#hg-f-bid-job')).toBeFocused();
  await expect(walk.locator('.hg-field label')).toHaveText(['Job name', 'Customer', 'Where the plans are']);
  await expect(page.locator('#hg-f-bid-where')).toHaveAttribute('placeholder', 'my Downloads folder');
  // empty fields leave blanks
  await expect(say(page, 'bid')).toHaveText('New bid: [job name] for [customer]. The plans are in [where the plans are]. Bid this job and set it up.');
  await expect(say(page, 'bid').locator('.hg-blank')).toHaveCount(3);
  await page.locator('#hg-f-bid-job').fill('Lakeview Lofts');
  await page.locator('#hg-f-bid-cust').fill('Bluestem Homes');
  await expect(say(page, 'bid')).toHaveText('New bid: Lakeview Lofts for Bluestem Homes. The plans are in [where the plans are]. Bid this job and set it up.');
  await expect(say(page, 'bid').locator('.hg-blank')).toHaveCount(1);
  await page.locator('#hg-f-bid-where').fill('my Downloads folder');
  const words = 'New bid: Lakeview Lofts for Bluestem Homes. The plans are in my Downloads folder. Bid this job and set it up.';
  await expect(say(page, 'bid')).toHaveText(words);
  await expect(page.locator('#hg-f-bid-where')).toBeFocused();   // typing redraws nothing else
  // what Claude does, and what is yours: from the Bid checklist
  await expect(walk.locator('.hg-card').nth(2).locator('li')).toHaveText(BID_LIST.slice(0, 5));
  await expect(walk.locator('.hg-card').nth(3).locator('li')).toHaveText(['Karl approved the price', 'Proposal sent to the customer']);
  await expect(walk.locator('.hg-where')).toHaveText('Open Claude on the office computer, paste it, and press Enter.');
  // Copy: the exact words on the clipboard; the button says so for a moment
  const copy = walk.locator('[data-copy="bid"]');
  await copy.click();
  expect(await copied(page)).toEqual([words]);
  await expect(copy).toHaveText('Copied');
  await expect(copy).toHaveText('Copy', { timeout: 4000 });
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-bid-walk.png' }); }
  await page.evaluate(() => toggleDarkMode());
  await page.waitForTimeout(300);
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/home-bid-walk-dark.png' });
  await page.evaluate(() => toggleDarkMode());
  // a refused clipboard: the words are selected, to copy by hand
  await catchClipboard(page, true);
  await walk.locator('[data-copy="bid"]').click();
  await expect(walk.locator('[data-copy="bid"]')).toHaveText('Press Ctrl+C');
  expect(await page.evaluate(() => String(window.getSelection()))).toBe(words);
  // Close (and the button again) closes it; the focus goes back to the button
  await walk.locator('.hg-close').click();
  await expect(page.locator('#hg-walk')).toHaveCount(0);
  await expect(buttons(page).filter({ hasText: 'Bid a new job' })).toBeFocused();
  await expect(buttons(page).filter({ hasText: 'Bid a new job' })).toHaveAttribute('aria-expanded', 'false');
  await buttons(page).filter({ hasText: 'Bid a new job' }).click();
  await expect(page.locator('#hg-f-bid-job')).toHaveValue('Lakeview Lofts');   // what was typed is still there
  await buttons(page).filter({ hasText: 'Bid a new job' }).click();
  await expect(page.locator('#hg-walk')).toHaveCount(0);
});

test('home: "Mark a job sold" picks the job from the ones in Bid and builds the words', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await catchClipboard(page);
  await station(page, 'Sold').click();
  await buttons(page).filter({ hasText: 'Mark a job sold' }).click();
  const walk = page.locator('#hg-walk');
  await expect(walk.locator('h4')).toHaveText('Mark a job sold · what to tell Claude');
  await expect(walk.locator('.hg-ready p')).toHaveText('Which job the customer said yes to.');
  const pick = page.locator('#hg-f-sold-job');
  await expect(pick).toBeFocused();
  await expect(pick.locator('option')).toHaveText(['Pick a job', 'Kuepers 2a', 'Trailside Resort']);
  await expect(say(page, 'sold')).toHaveText('[job] sold. Assign a P.O. and set up the job.');
  await pick.selectOption('Trailside Resort');
  await expect(say(page, 'sold')).toHaveText('Trailside Resort sold. Assign a P.O. and set up the job.');
  await expect(walk.locator('.hg-card').nth(2).locator('li')).toHaveText(SOLD_LIST);
  await expect(walk.locator('.hg-card').nth(3)).toContainText('Nothing on this list.');
  await walk.locator('[data-copy="sold"]').click();
  expect(await copied(page)).toEqual(['Trailside Resort sold. Assign a P.O. and set up the job.']);
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-sold-walk.png' }); }
  // with no jobs in Bid, the job is typed
  await page.evaluate(() => boardCards.filter((c) => c.column === 'bid').forEach((c) => { c.column = 'sold'; c.manualColumn = 'sold'; }));
  await redraw(page);
  await expect(page.locator('#hg-f-sold-job')).toHaveAttribute('type', 'text');
  await expect(page.locator('#hg-f-sold-job')).toHaveValue('Trailside Resort');   // what was picked stays, now as text
  await expect(say(page, 'sold')).toHaveText('Trailside Resort sold. Assign a P.O. and set up the job.');
  await page.locator('#hg-f-sold-job').fill('');
  await expect(say(page, 'sold')).toHaveText('[job] sold. Assign a P.O. and set up the job.');
  await page.locator('#hg-f-sold-job').fill('River Links');
  await expect(say(page, 'sold')).toHaveText('River Links sold. Assign a P.O. and set up the job.');
});

test('home: Design and Billing have a small "Tell Claude" box for their Claude items; Bid, Sold, Cut, Panel and Deliver do not', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await catchClipboard(page);
  const ask = page.locator('#homeGuideBody .hg-ask');
  for (const name of ['Bid', 'Sold', 'Cut', 'Panel', 'Deliver']) {
    await station(page, name).click();
    await expect(ask).toHaveCount(0);
  }
  await station(page, 'Design').click();
  await expect(ask).toHaveCount(1);
  await expect(ask.locator('h4')).toHaveText('Tell Claude');
  await expect(ask.locator('#hg-f-design-job option')).toHaveText(['Pick a job', 'Chad Hendrickson', 'Modern Roots']);
  await expect(ask.locator('.hg-say')).toHaveText(["What's next on [job]?", 'Review the panels for [job].', 'Make the elevation sheets for [job].']);
  await ask.locator('#hg-f-design-job').selectOption('Modern Roots');
  await expect(ask.locator('.hg-say')).toHaveText(["What's next on Modern Roots?", 'Review the panels for Modern Roots.', 'Make the elevation sheets for Modern Roots.']);
  await ask.locator('[data-copy="design-review"]').click();
  expect(await copied(page)).toEqual(['Review the panels for Modern Roots.']);
  await expect(ask.locator('.hg-where')).toHaveText('Open Claude on the office computer, paste it, and press Enter.');
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-design-ask.png' }); }
  await station(page, 'Billing').click();
  await expect(ask.locator('.hg-say')).toHaveText(['Check the real hours against the bid for [job].']);
  await expect(ask.locator('#hg-f-bill-job option')).toHaveCount(7);
  await ask.locator('#hg-f-bill-job').selectOption('Primrose');
  await ask.locator('[data-copy="bill-hours"]').click();
  expect((await copied(page)).slice(-1)).toEqual(['Check the real hours against the bid for Primrose.']);
  await expect(buttons(page)).toHaveText(['Jobs to invoice (6)']);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-billing.png' }); }
});

test('home: a redraw keeps the step picked, the walkthrough open and what was typed', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  await station(page, 'Sold').click();
  await buttons(page).filter({ hasText: 'Mark a job sold' }).click();
  await page.locator('#hg-f-sold-job').selectOption('Kuepers 2a');
  await station(page, 'Bid').click();
  await buttons(page).filter({ hasText: 'Bid a new job' }).click();
  await page.locator('#hg-f-bid-job').fill('Lakeview Lofts');
  await page.locator('#hg-f-bid-cust').fill('Bluestem');
  // a new snapshot: a job moved to Sold, a checklist edited
  await page.evaluate(() => { const c = boardCards.find((x) => x.title === 'Trailside Resort'); c.column = 'sold'; c.manualColumn = 'sold'; BOARD_COLUMNS.find((x) => x.id === 'bid').defaultChecklist.push({ id: 'b10', text: 'Site visit' }); });
  await redraw(page);
  await expect(station(page, 'Bid')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#hg-walk')).toBeVisible();
  await expect(page.locator('#hg-f-bid-job')).toHaveValue('Lakeview Lofts');
  await expect(page.locator('#hg-f-bid-cust')).toHaveValue('Bluestem');
  await expect(say(page, 'bid')).toHaveText('New bid: Lakeview Lofts for Bluestem. The plans are in [where the plans are]. Bid this job and set it up.');
  await expect(buttons(page)).toHaveText(['Bid a new job', 'Jobs in Bid (1)']);
  await expect(items(page).last().locator('b')).toHaveText('Site visit');
  await expect(page.locator('#hg-walk .hg-card').nth(3).locator('li')).toHaveText(['Karl approved the price', 'Proposal sent to the customer', 'Site visit']);
  // another step closes the walkthrough; the Sold job picked is kept
  await station(page, 'Sold').click();
  await expect(page.locator('#hg-walk')).toHaveCount(0);
  await buttons(page).filter({ hasText: 'Mark a job sold' }).click();
  await expect(page.locator('#hg-f-sold-job')).toHaveValue('Kuepers 2a');   // still in Bid: still picked
  await expect(page.locator('#hg-f-sold-job option')).toHaveText(['Pick a job', 'Kuepers 2a']);
});

test('home: on a Board that is not APS\'s: "How a job runs", every column a step with a plain icon, its checklist and assignee, one button, no "Tell Claude"', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#homeGuideBody .hg-lead h2')).toHaveText('How a job runs');
  await expect(page.locator('#homeGuideBody .hg-lead span')).toHaveText('Five steps, bid to invoiced. Pick one.');
  await expect(stations(page).locator('.hg-stn-name')).toHaveText(['Bid', 'Scheduled', 'Active', 'Complete', 'Invoiced']);
  await expect(stations(page).locator('.hg-n')).toHaveText(['1', '2', '3', '4', '5']);
  await expect(stations(page).locator('.hg-plain-icon')).toHaveCount(5);
  await expect(panel(page).locator('.hg-line')).toHaveCount(0);
  await expect(facts(page).locator('dt')).toHaveText(['Next on the Board']);
  await expect(facts(page).locator('dd')).toHaveText(['Scheduled']);
  const n = await page.evaluate(() => boardCards.filter((c) => { const f = findJob(c.jobId); return c.column === BOARD_COLUMNS[0].id && f && !f.job.archived && isJobVisibleToMe(f.job); }).length);
  await expect(buttons(page)).toHaveText(['Jobs in Bid (' + n + ')']);
  await expect(page.locator('#homeGuideBody .hg-ask, #homeGuideBody .hg-walk')).toHaveCount(0);
  await expect(page.locator('#homeGuideBody')).not.toContainText('Claude');
  expect(await scanHome(page)).toEqual([]);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-default-board.png' }); }
  // its checklist and assignee, as they are: no guidance, no "Claude", even for an item APS knows
  await page.evaluate(() => { const c = BOARD_COLUMNS[1]; c.defaultChecklist = [{ id: 'x1', text: 'Plans in the Bidding folder' }, { id: 'x2', text: 'Crew booked' }]; c.checklistAssigneeOverride = 'karl'; cachedUserRoster = [{ username: 'karl', displayName: 'Karl Hedrickson', isLead: true }]; });
  await redraw(page);
  await station(page, 'Scheduled').click();
  await expect(items(page).locator('b')).toHaveText(['Plans in the Bidding folder', 'Crew booked']);
  await expect(items(page).locator('small')).toHaveCount(0);
  await expect(items(page).locator('.hg-who')).toHaveText(['Karl', 'Karl']);
  await expect(facts(page).locator('dt')).toHaveText(['Owner', 'Next on the Board']);
  await expect(page.locator('#homeGuideBody')).not.toContainText('Claude');
  await station(page, 'Invoiced').click();
  await expect(facts(page)).toHaveCount(0);
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: SHOTS + '/home-default-board-step.png' }); }
});

test('home: at 1920 one row; with the Jobs list open it still reads; on a phone the track wraps four across, one column, no sideways scroll', async ({ page }) => {
  await setup(page, { width: 1920, height: 1080, mock: APS_MOCK });
  await apsBoard(page);
  const ys = async () => stations(page).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
  expect(new Set(await ys()).size).toBe(1);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-1920.png' }); }
  // 1366 with the Jobs list open: still one row of steps, nothing sideways
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.locator('#jobRailToggleBtn').click();
  await expect(page.locator('body')).toHaveClass(/job-rail-open/);
  await page.waitForTimeout(400);
  expect(new Set(await ys()).size).toBe(1);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/home-1366-jobs-open.png' });
  await page.locator('#jobRailToggleBtn').click();
  // a phone
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => setMobileView('home'));
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  const rows = await ys();
  expect(new Set(rows.slice(0, 4)).size).toBe(1);
  expect(new Set(rows.slice(4)).size).toBe(1);
  expect(rows[4]).toBeGreaterThan(rows[0]);
  for (const b of await stations(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right))) expect(b).toBeLessThanOrEqual(390);
  const what = await box(panel(page).locator('.hg-what'));
  const how = await box(panel(page).locator('.hg-how'));
  expect(how.y).toBeGreaterThan(what.b - 1);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  await expect(page.locator('#brandHomeBtn')).toBeVisible();
  await expect(page.locator('#tab-home')).toHaveCount(0);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-phone.png' }); await page.screenshot({ path: SHOTS + '/home-phone-full.png', fullPage: true }); }
  // the walkthrough on a phone: right under its buttons, nothing sideways
  await buttons(page).filter({ hasText: 'Bid a new job' }).click();
  await page.locator('#hg-f-bid-job').fill('Lakeview Lofts');
  const walk = await box(page.locator('#hg-walk'));
  expect(walk.y).toBeGreaterThan((await box(buttons(page).first())).b);
  expect(walk.y).toBeLessThan(how.y + 1);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(300); await page.locator('#hg-walk').scrollIntoViewIfNeeded(); await page.screenshot({ path: SHOTS + '/home-phone-walk.png' }); }
  // a button on a phone opens its page
  await station(page, 'Panel').click();
  await buttons(page).filter({ hasText: 'Open Panel' }).click();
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
  // (the rail widens over 0.3s: wait for it rather than measuring mid-slide)
  await expect.poll(async () => (await page.locator('#jobRail').boundingBox()).width).toBeGreaterThan(300);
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

test('tour and help: the tour walks to the end on Scheduling (Job Chat and the TeamSync name included); Help tells what Home (how a job runs) and Job Chat are', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page);
  // the slides say what Home is now
  await page.evaluate(() => openTutorialSlides());
  await page.evaluate(() => tutorialSlideNext());
  await expect(page.locator('#onbTutTitle')).toHaveText('Home: how a job runs');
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
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('how a job runs');
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('Tell Claude');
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

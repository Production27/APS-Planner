const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// Production pictures follow job order, independent of Board order.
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

async function chooseStep(page, key) {
  const button = page.locator('#appNavNotch [data-step="' + key + '"]');
  if (!(await button.isVisible())) await page.locator('#area-production').click();
  if (!(await button.evaluate(el => el.classList.contains('active')))) await button.click();
}

async function setup(page, { built = true, bunks = false, width = 1366, height = 800, before, mock = {}, gate, user = 'testadmin', role = 'admin', reload = false } = {}) {
  // A file:// reload can start with an empty localStorage before any app
  // script runs. Give persistence tests an HTTP origin backed by the same
  // local files. No server, service worker or storage reseeding.
  let url = APP_URL;
  if (reload) {
    const { fileURLToPath } = require('node:url');
    url = 'http://teamsync.test/index.html';
    await page.route('http://teamsync.test/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (!/^\/(index\.html|dist\/app\.bundle\.js|assets\/[\w./-]+|styles\/[\w-]+\.css|manifest\.webmanifest|version\.txt)$/.test(path)) return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL(path.slice(1), APP_URL)) });
    });
  }
  // Exercise the usable loading/fallback UI without compiling scenes in every worker.
  await page.route('**/dist/home3d.js*', route => route.abort());
  await page.setViewportSize({ width, height });
  await seedSession(page, { role, username: user });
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
  await page.goto(url);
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
  await stages(page, PANEL_STAGES, []);
  // the header across the top holds the logo and name, then the areas
  const rail = await page.locator('#areaRail').boundingBox();
  const brand = await page.locator('.app-nav-brand').boundingBox();
  expect(rail.y + rail.height).toBeLessThanOrEqual(61);
  expect(rail.x).toBeGreaterThan(brand.x + brand.width - 1);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveText(['Scheduling', 'Production', 'Lumber']);
  const sched = await page.locator('#area-sched').boundingBox();
  const productionBtn = await page.locator('#area-production').boundingBox();
  expect(Math.abs(productionBtn.y - sched.y)).toBeLessThan(2);   // side by side
  expect(productionBtn.x).toBeGreaterThan(sched.x + sched.width - 1);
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
  const spot = async () => (await page.locator('#area-production').boundingBox()).x;
  const productionX = await spot();
  await chooseStep(page, 'panel');
  await page.locator('#tab-bunks').click();
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  await expect(page.locator('#stepPages .active')).toHaveText('Bunk Organizer');
  expect(await spot()).toBe(productionX);
  await page.locator('#area-sched').click();   // Scheduling opens the page used last there
  await expect(page.locator('#panel-gantt')).toHaveClass(/active/);
  expect(await spot()).toBe(productionX);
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

// A step's home page (src/app/step-home.ts): its rows, by job name.
const shRows = (page, tab) => page.locator('#' + tab + 'Body .sh-job');
const shRow = (page, tab, name) => shRows(page, tab).filter({ has: page.locator('.sh-left > .sh-name', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) });

test("areas: Panel's first page is Panel's home: the feet in one line, the jobs in Panel with their next move; a name opens its card; Mark panels built opens the Built page; the feet per day are on the Built page", async ({ page }) => {
  const asked = await setup(page, { mock: {
    jobs: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', rank: 0, built: 0, total: 50 }],
    today: Object.assign({}, today, {
      now: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', unit: '', pct: 41, start: '2026-12-09', finish: TODAY, deliver: '2026-12-19', cut: 100 }],
      next: [{ projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: '', pct: null, start: '2026-12-16', finish: '2026-12-18', deliver: '', cut: 31 },
        { projectId: 'p1', jobId: 'jx', name: 'Highland', unit: '4 F1 · Ext', pct: null, start: '2026-12-16', finish: '2026-12-18', deliver: '', cut: 0 }],
    }),
  } });
  await expect(page.locator('#tab-dtoday')).toHaveJSProperty('hidden', true);
  const names = await stages(page, PANEL_STAGES, [
    { job: 'job-1', column: 'panel', tasks: [['panel', -3, -1], ['deliver', 2, 2]], checklists: { panel: [{ id: 'p1', text: 'Exterior walls built', done: true }] } },
    { job: 'job-2', column: 'cut', tasks: [['panel', 5, 5]] },
  ]);
  await chooseStep(page, 'panel');
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#area-production')).toHaveClass(/active/);
  // the page is named for its step: the tab, its tooltip and the name under the header
  await expect(page.locator('#stepPages button:visible')).toHaveText(['Panel', 'Built']);
  await expect(page.locator('#tab-ptoday')).toHaveAttribute('title', 'Panel');
  await expect(page.locator('#tab-ptoday')).toHaveAccessibleName('Panel');
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  // the head: the step's number (its place among the Board's steps), its name; no buttons
  await expect(page.locator('#ptodayBody .sh-num')).toHaveText('3');   // Bid, Cut, Panel
  await expect(page.locator('#ptodayBody .sh-title')).toContainText('Panel');
  await expect(page.locator('#ptodayBody .sh-head .sh-btn')).toHaveCount(0);
  // the feet, in one flat line
  await expect(page.locator('#ptodayBody .sh-status .sh-stat')).toHaveText(['412 ft built today', '1,151 ft this week']);
  // the job in Panel: late (Panel was due yesterday), when it delivers, how far it is built
  const row = shRows(page, 'ptoday');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.sh-left > .sh-name')).toHaveText(names[0].name);
  await expect(row.locator('.sh-meta')).toContainText('Was due');
  await expect(row.locator('.sh-meta')).toContainText('delivers');
  await expect(row.locator('.sh-meta')).toContainText('41% built');
  await expect(row.locator('.sh-meta .sh-late')).toHaveCount(1);
  await expect(row.locator('.sh-bars i')).toHaveCount(3);
  await expect(row.locator('.sh-bars i.d')).toHaveCount(1);
  await expect(row.locator('.sh-bars i.n')).toHaveCount(1);
  await expect(row.locator('.sh-on')).toHaveText('1 of 3 done · now on Interior walls built');
  // the next move: nobody is set for Panel here; build the interior walls; Mark panels built is right there
  await expect(row.locator('.sh-who')).toHaveText('Next up');
  await expect(row.locator('.sh-do')).toHaveText('Build the interior walls');
  await expect(row.locator('.sh-hint')).toHaveText('Same. TeamSync adds up the feet per day.');
  await expect(row.locator('.sh-next .sh-tick')).toHaveText('Interior walls built');
  // coming from Cut: the job matched to its card (its name opens it), one with no card is plain text
  const coming = page.locator('#ptodayBody .sh-coming');
  await expect(coming.locator('.sh-cap')).toHaveText('Coming from Cut');
  await expect(coming.locator('.sh-coming-row')).toHaveCount(2);
  await expect(coming.locator('.sh-coming-row').first().locator('.sh-name')).toHaveText(names[1].name);
  await expect(coming.locator('.sh-coming-row').first().locator('.sh-coming-pct')).toHaveText('31% cut');
  await expect(coming.locator('.sh-coming-row').nth(1).locator('.sh-name')).toHaveCount(0);
  await expect(coming.locator('.sh-coming-row').nth(1)).toContainText('Highland');

  // the tick in the next move is the card's own Panel checklist
  await row.locator('.sh-next .sh-tick input').click();
  await expect(shRows(page, 'ptoday').locator('.sh-on')).toHaveText('2 of 3 done · now on Bunks stacked and labeled');
  expect(await page.evaluate(() => boardCards.find((c) => c.jobId === 'job-1').checklists.panel.filter((i) => i.done).map((i) => i.id))).toEqual(['p1', 'p2']);
  await expect(shRows(page, 'ptoday').locator('.sh-do')).toHaveText('Stack and label the bunks');
  await expect(shRows(page, 'ptoday').locator('.sh-next .sh-btn')).toHaveCount(0);   // Mark panels built goes with the walls only
  // the bars open the whole checklist under the row; it stays open when the page is redrawn
  const prog = shRows(page, 'ptoday').locator('.sh-prog');
  await expect(prog).toHaveAttribute('aria-expanded', 'false');
  await expect(shRows(page, 'ptoday').locator('.sh-item')).toHaveCount(0);
  await prog.click();
  await expect(shRows(page, 'ptoday').locator('.sh-prog')).toHaveAttribute('aria-expanded', 'true');
  await expect(shRows(page, 'ptoday').locator('.sh-item')).toHaveCount(3);
  await expect(shRows(page, 'ptoday').locator('.sh-item.done')).toHaveCount(2);
  await shRows(page, 'ptoday').locator('.sh-item', { hasText: 'Interior walls built' }).locator('input').uncheck();
  await expect(shRows(page, 'ptoday').locator('.sh-on')).toHaveText('1 of 3 done · now on Interior walls built');
  await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); boardCards.find((c) => c.jobId === 'job-1').checklists.panel.find((i) => i.id === 'p3').done = true; renderAll(); });
  await expect(shRows(page, 'ptoday').locator('.sh-on')).toHaveText('2 of 3 done · now on Interior walls built');
  await expect(shRows(page, 'ptoday').locator('.sh-item')).toHaveCount(3);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/panel-home-small.png' }); }

  // the job's name opens the card window, the same one the Board opens; the page follows what changed there
  await shRows(page, 'ptoday').locator('.sh-left > .sh-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0].name);
  await page.locator('#c_title').fill('Renamed In The Window');
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  await expect(shRows(page, 'ptoday').locator('.sh-left > .sh-name')).toHaveText('Renamed In The Window');
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);

  // Mark panels built opens the Built page on that job
  await shRows(page, 'ptoday').locator('.sh-next .sh-btn', { hasText: 'Mark panels built' }).click();
  await expect(page.locator('#panel-built')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  await expect(page.locator('#stepPages .active')).toHaveText('Built');
  await expect(page.locator('#builtJob')).toHaveValue('p1|job-1');
  expect(asked.some((b) => b.action === 'get' && b.jobId === 'job-1')).toBe(true);
  // the feet per day, all jobs, at the bottom of the Built page
  const feet = page.locator('#builtBody .built-feet');
  await expect(feet.locator('.pt-cap')).toHaveText('Feet per day, all jobs');
  await expect(feet.locator('tr')).toHaveCount(3);
  await expect(feet.locator('tr').nth(1)).toContainText('Today');
  await expect(feet.locator('tr').nth(1)).toContainText('Howard Lake 300, Modern Roots 112');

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

test("areas: Cut's first page is Cut's home: what each saw is on in one line, the jobs in Cut with the saws' percent and their next move, what is next; Saws lists the files", async ({ page }) => {
  await setup(page, { mock: { cut: Object.assign({}, cut, {
    now: [{ projectId: 'p1', jobId: 'job-1', name: 'Project Summary 1', unit: '', pct: 31, start: '2026-12-10', finish: '2026-12-15', panel: '2026-12-16' },
      { projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: 'Ext', pct: 50, start: '2026-12-10', finish: '2026-12-15', panel: '' },
      { projectId: 'p1', jobId: 'job-2', name: 'Project Summary 2', unit: 'Int', pct: 10, start: '2026-12-10', finish: '2026-12-15', panel: '' }],
  }) } });
  const names = await stages(page, [{ id: 'design', label: 'Design' }].concat(PANEL_STAGES), [
    { job: 'job-1', column: 'cut', tasks: [['cut', -1, 1], ['panel', 2, 3]] },
    { job: 'job-2', column: 'cut', tasks: [['cut', 0, 2]] },
  ]);
  await chooseStep(page, 'cut');
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await expect(page.locator('#stepPages button:visible')).toHaveText(['Cut', 'Saws']);
  await expect(page.locator('#appNavPage')).toHaveText('Cut');
  await expect(page.locator('#ctodayBody .sh-num')).toHaveText('3');   // Bid, Design, Cut
  // what each saw is on, one flat line
  await expect(page.locator('#ctodayBody .sh-status .sh-stat')).toHaveText(['Saw 1: Highland, 31%, last cut today 2:05 PM', 'Saw 2: nothing cut lately']);
  // one saw row for the job: its percent in the short line; two (exterior and interior): each part's percent
  const one = shRow(page, 'ctoday', names[0].name);
  await expect(one.locator('.sh-meta')).toHaveText(/^31% cut · due .* · panel starts /);
  const two = shRow(page, 'ctoday', names[1].name);
  await expect(two.locator('.sh-meta')).toContainText('Ext 50% cut, Int 10% cut');
  await expect(one.locator('.sh-on')).toHaveText('0 of 2 done · now on Saw files loaded');
  await expect(one.locator('.sh-do')).toHaveText('Saw files loaded');   // an item APS does not know: its own words
  await expect(one.locator('.sh-hint')).toHaveCount(0);
  await one.locator('.sh-next .sh-tick input').click();
  await expect(shRow(page, 'ctoday', names[0].name).locator('.sh-on')).toHaveText('1 of 2 done · now on All pieces cut');
  // what is next: a job with no Board card is plain text
  const coming = page.locator('#ctodayBody .sh-coming');
  await expect(coming.locator('.sh-cap')).toHaveText('Coming from Design');
  await expect(coming).toContainText('Chad Hendrickson');
  await expect(coming).toContainText('cut starts Mon, 12/14');
  await expect(coming.locator('.sh-name')).toHaveCount(0);
  // the job's name opens its card window
  await one.locator('.sh-left > .sh-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0].name);
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);

  await page.locator('#tab-csaws').click();
  await expect(page.locator('#panel-csaws')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Cut');
  await expect(page.locator('#stepPages .active')).toHaveText('Saws');
  await expect(page.locator('#tab-csaws')).toHaveAttribute('title', 'Saws');
  await expect(page.locator('#csawsBody .ct-table tr')).toHaveCount(3);
  await expect(page.locator('#csawsBody .ct-table tr').nth(1)).toContainText('620 of 2,000');
  await expect(page.locator('#csawsBody .ct-table tr').nth(2)).toContainText('no job matched');
  await expect(page.locator('#csawsBody')).toContainText('Nothing loaded in the last three weeks.');
});

test("areas: Cut's home still shows the jobs and their next move when the saws' numbers do not load, and with no shop pages has no status line", async ({ page }) => {
  await setup(page, { mock: { cut: 'fail' } });
  const names = await stages(page, PANEL_STAGES, [{ job: 'job-1', column: 'cut', tasks: [['cut', 0, 1]] }]);
  await chooseStep(page, 'cut');
  await expect(page.locator('#ctodayBody .sh-status')).toHaveText("The saws' numbers couldn't be loaded. Try again in a moment.");
  await expect(shRows(page, 'ctoday').locator('.sh-left > .sh-name')).toHaveText(names[0].name);
  await expect(shRows(page, 'ctoday').locator('.sh-on')).toHaveText('0 of 2 done · now on Saw files loaded');
});

test("areas: Cut's and Panel's homes without the shop pages: no status line, the jobs still there", async ({ page }) => {
  await setup(page, { built: false });
  await stages(page, PANEL_STAGES, [{ job: 'job-1', column: 'cut', tasks: [['cut', 0, 1]] }, { job: 'job-2', column: 'panel', tasks: [['panel', 0, 1]] }]);
  await chooseStep(page, 'cut');
  await expect(page.locator('#ctodayBody .sh-status')).toHaveCount(0);
  await expect(shRows(page, 'ctoday')).toHaveCount(1);
  await chooseStep(page, 'panel');
  await expect(page.locator('#ptodayBody .sh-status')).toHaveCount(0);
  await expect(shRows(page, 'ptoday')).toHaveCount(1);
  await expect(shRows(page, 'ptoday').locator('.sh-next .sh-btn')).toHaveCount(0);   // no Built page here: no Mark panels built
});

test('areas: TeamSync opens on the area you used last', async ({ page }) => {
  await setup(page, { before: () => localStorage.setItem('teamsync_area_v1', 'panel') });
  await stages(page, PANEL_STAGES, []);
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#area-production')).toHaveClass(/active/);
});

test('areas on a phone: a strip of areas above the pages, only when there is more than one', async ({ page }) => {
  await setup(page, { width: 390, height: 780 });
  await expect(page.locator('#areaRail')).toBeHidden();
  await stages(page, PANEL_STAGES, [{ job: 'job-1', column: 'panel', tasks: [['panel', 0, 1], ['deliver', 2, 2]] }]);
  await chooseStep(page, 'panel');
  const areas = await page.locator('#areaRail').boundingBox();
  const pages = await page.locator('#appNavNotch').boundingBox();
  expect(pages.y).toBeGreaterThan(areas.y + areas.height - 1);
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'ptoday');
  await expect(page.locator('#ptodayBody .sh-status')).toBeVisible();
  // the rows on a phone: the job, then its next move under it; the checklist opens under the row; easy to tap
  const left = await page.locator('#ptodayBody .sh-left').boundingBox();
  const next = await page.locator('#ptodayBody .sh-next').boundingBox();
  expect(next.y).toBeGreaterThan(left.y + left.height - 1);
  await page.locator('#ptodayBody .sh-prog').click();
  await expect(page.locator('#ptodayBody .sh-item')).toHaveCount(3);
  for (const sel of ['#ptodayBody .sh-left > .sh-name', '#ptodayBody .sh-prog', '#ptodayBody .sh-next .sh-tick', '#ptodayBody .sh-item']) expect((await page.locator(sel).first().boundingBox()).height).toBeGreaterThanOrEqual(40);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
});

test('areas on a phone: with only Scheduling there is no strip', async ({ page }) => {
  await setup(page, { built: false, width: 390, height: 780 });
  await expect(page.locator('#tab-jobs')).toBeVisible();
  await expect(page.locator('#areaRail')).toBeHidden();
});

test('areas: Lumber is a placeholder page until Dwight\'s program is ready', async ({ page }) => {
  await setup(page);
  await stages(page, PANEL_STAGES, []);
  await page.locator('#area-lumber').click();
  await expect(page.locator('#panel-lyard')).toHaveClass(/active/);
  await expect(page.locator('#area-lumber')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch .nav-tab:visible .nav-tab-label')).toHaveText(['Lumber']);
  await expect(page.locator('#appNavPage')).toHaveText('Lumber');   // the page's name is the area's: once
  await expect(page.locator('#lyardBody')).toContainText('Dwight');
  await expect(page.locator('#lyardBody .ly-row')).toHaveCount(4);
});

test('areas: no Lumber area without the APS pages', async ({ page }) => {
  await setup(page, { built: false });
  await expect(page.locator('#area-lumber')).toBeHidden();
});

test("areas: Deliver's home lists the deliveries by date (day passed, this week, next week) for every job with a Deliver task, each with its next move", async ({ page }) => {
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
      { column: 'panel', tasks: [['panel', add(today, -3), add(today, -1)], ['deliver', thisWeek, thisWeek]], checklists: { panel: [{ id: 'p1', text: 'Exterior walls built', done: true }, { id: 'p2', text: 'Interior walls built', done: true }] } },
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
  // the trucks the Bunk Organizer planned for the job delivering this week
  const jid = await page.evaluate(() => boardCards[0].jobId);
  await page.route('**/hub/built', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.action !== 'trucks') return route.fallback();
    route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify({ jobs: [{ projectId: 'p1', jobId: jid, plans: [{ project: 'X', floor: '1', label: '', trucks: 4, hand: false }] }] }) });
  });
  await expect(page.locator('#area-production')).toBeVisible();
  await chooseStep(page, 'deliver');
  await expect(page.locator('#area-production')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch [data-step].active')).toHaveAccessibleName('Deliver');
  await expect(page.locator('#appNavPage')).toHaveText('Deliver');
  await expect(page.locator('#pdeliverBody .sh-num')).toHaveText('4');   // Bid, Cut, Panel, Deliver
  // flat headings, in date order
  const groups = page.locator('#pdeliverBody .sh-group');
  await expect(groups.locator(':scope > .sh-cap')).toHaveText(['Delivery day passed, not ticked yet', 'This week', 'Next week']);
  // a delivery whose day passed with nothing ticked: late
  await expect(groups.nth(0)).toHaveClass(/sh-group-warn/);
  await expect(groups.nth(0).locator('.sh-left > .sh-name')).toHaveText(names[2]);
  await expect(groups.nth(0).locator('.sh-meta .sh-late')).toContainText('Was to deliver');
  await expect(groups.nth(0).locator('.sh-on')).toHaveText('0 of 3 done · now on Trucks planned');
  // this week: the job in Panel (not in the Deliver column), its panels, the trucks planned, its next move
  const week = groups.nth(1);
  await expect(week.locator('.sh-job')).toHaveCount(1);
  await expect(week.locator('.sh-left > .sh-name')).toHaveText(names[0]);
  await expect(week.locator('.sh-meta')).toContainText('Panel checklist 2 of 3');
  await expect(week.locator('.sh-meta')).toContainText('4 trucks planned in Bunk Organizer');
  await expect(week.locator('.sh-bars i')).toHaveCount(3);
  await expect(week.locator('.sh-do')).toHaveText('Plan the trucks');
  await expect(week.locator('.sh-next .sh-btn')).toHaveCount(0);   // no Bunk Organizer here
  await week.locator('.sh-next .sh-tick input').click();
  await expect(page.locator('#pdeliverBody .sh-group').nth(1).locator('.sh-on')).toHaveText('1 of 3 done · now on Delivery ticket made');
  expect(await page.evaluate(() => boardCards[0].checklists.deliver.filter((i) => i.done).map((i) => i.id))).toEqual(['v1']);
  // next week: the job coming from Cut
  await expect(groups.nth(2).locator('.sh-left > .sh-name')).toHaveText(names[1]);
  await expect(groups.nth(2).locator('.sh-meta')).toContainText('Delivers');
  // a job's name opens its card window here too
  await week.locator('.sh-left > .sh-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue(names[0]);
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
  // nothing this week or next: one plain line under the heading
  await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); jobs.forEach((j) => { j.tasks = (j.tasks || []).filter((t) => t.columnId !== 'deliver'); }); renderAll(); });
  await expect(page.locator('#pdeliverBody .sh-group > .sh-cap')).toHaveText(['This week', 'Next week']);
  await expect(page.locator('#pdeliverBody .sh-group .sh-none')).toHaveText(['No deliveries scheduled this week.', 'No deliveries scheduled next week.']);
});

// ---- Home: the map of how a job runs at APS; each step's home page; Home is not a page of Scheduling;
// Job Chat under the Jobs button; the TeamSync name goes Home; Deliver has its own step; the same words ----

// Design, Cut, Panel and Deliver stages with a job in each (Deliver: one this week, one whose day passed unticked).
const ALL_STAGES = [{ id: 'design', label: 'Design' }].concat(PANEL_STAGES);
const ALL_PLAN = [
  { job: 'job-1', column: 'design' },
  { job: 'job-2', column: 'cut', tasks: [['cut', 0, 1]] },
  { job: 'job-3', column: 'panel', tasks: [['panel', 0, 1], ['deliver', 0, 0]] },
  { job: 'job-4', column: 'deliver', tasks: [['deliver', -3, -3]] },
];
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// A realistic APS Board: the seven steps with their real standard checklists and owners, plus a column
// that is not a step, and the starter jobs renamed and spread over them at different checklist points.
// plan rows: [name, column, tasks [[stage, start, finish]] (days from today), checklists, job folder link].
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
];
// stored items carry their text, as the Board writes them
const TEXT_OF = {};
[['b', BID_LIST], ['s', SOLD_LIST], ['d', DESIGN_LIST], ['c', ['EHX', 'Lumber on hand', 'Cut done']], ['p', ['Exterior walls built', 'Interior walls built', 'Bunks stacked and labeled']], ['v', ['Trucks planned', 'Delivery ticket made', 'Delivered']], ['i', ['Real hours checked against the bid', 'Invoice sent']]]
  .forEach(([prefix, texts]) => texts.forEach((t, i) => { TEXT_OF[prefix + (i + 1)] = t; }));
const done = (ids) => ids.map((id) => ({ id, text: TEXT_OF[id] || id, done: true }));
const FOLDER = 'https://drive.google.com/drive/folders/abc123';
const APS_PLAN = [
  ['Trailside Resort', 'bid', [['bid', -3, 4]], { bid: done(['b1', 'b2', 'b3', 'b4', 'b5']) }, FOLDER],
  ['Kuepers 2a', 'bid', [['bid', 1, 6]], { bid: done(['b1']) }],
  ['River Links', 'sold', [['cut', 9, 11]], { sold: done(['s1', 's2', 's3']) }],
  ['Modern Roots', 'design', [['cut', 8, 10]], { design: done(['d1', 'd2']) }, FOLDER],
  ['Chad Hendrickson', 'design', [['cut', 3, 5]], { design: done(['d1', 'd2', 'd3', 'd4', 'd5']) }],
  ['Highland', 'cut', [['cut', -2, 3], ['panel', 4, 6]], { cut: done(['c1']) }],
  ['Sawatzke', 'cut', [['cut', -4, -1]], { cut: done(['c1', 'c2']) }],
  ['Howard Lake', 'panel', [['panel', -2, 2], ['deliver', 5, 5]], { panel: done(['p1']) }],
  ['Dance Unit', 'deliver', [['deliver', 2, 2]], { deliver: done(['v1']) }],
  ['Jim Weber', 'deliver', [['deliver', -5, -5]]],
  ['Kids Haven', 'billing', [], { billing: done(['i1']) }], ['Bald Eagle', 'billing'], ['Primrose', 'billing'], ['Weber Garage', 'billing'], ['Ostrom', 'billing'], ['Lakeview', 'billing'],
  ['Loose Lumber A', 'loose'], ['Loose Lumber B', 'loose'], ['Loose Lumber C', 'loose'],
  ['Highland 3', 'design', [['cut', -1, 2]], { design: done(['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7']) }],
];
const ROSTER = [{ username: 'karl', displayName: 'Karl Hedrickson', isLead: true }, { username: 'dwight', displayName: 'Dwight Larson', isLead: true }, { username: 'reid', displayName: 'Reid Olson', isLead: true }];
// The saws' and the Built page's numbers for those jobs (job-6 Highland, job-7 Sawatzke, job-8 Howard Lake).
const APS_MOCK = {
  cut: { today: TODAY, next: [], now: [{ projectId: 'p1', jobId: 'job-6', name: 'Highland', unit: '', pct: 31, start: '', finish: '', panel: '' }, { projectId: 'p1', jobId: 'job-7', name: 'Sawatzke', unit: '', pct: 60, start: '', finish: '', panel: '' }],
    saws: [{ saw: 'Saw 1', files: [{ file: 'HL41Ext', job: 'Highland', cut: 620, of: 2000, pct: 31, last: TODAY + 'T14:05' }] }, { saw: 'Saw 2', files: [{ file: 'SAW1', job: 'Sawatzke', cut: 300, of: 500, pct: 60, last: TODAY + 'T13:40' }] }] },
  today: Object.assign({}, today, { now: [{ projectId: 'p1', jobId: 'job-8', name: 'Howard Lake', unit: '', pct: 41, start: '', finish: '', deliver: '', cut: 100 }], next: [] }),
  jobs: [{ projectId: 'p1', jobId: 'job-8', name: 'Howard Lake', rank: 0, built: 41, total: 100 }],
};

async function apsBoard(page, { columns = APS_COLUMNS, plan = APS_PLAN } = {}) {
  // The overlay starts hidden and stays hidden on a cached reload. Wait for
  // loadActiveProjectData to install the starter jobs and Board before
  // replacing its columns, or the IndexedDB read can overwrite this fixture.
  await page.waitForFunction(() => typeof jobs !== 'undefined' && jobs.length > 0);
  return page.evaluate(([cols, rows, roster]) => {
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const add = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    cachedUserRoster = roster;
    BOARD_COLUMNS.splice(0, BOARD_COLUMNS.length, ...cols);
    const live = jobs.filter((j) => !j.archived);
    const out = {};
    rows.forEach(([name, column, tasks, checklists, folder], i) => {
      const job = live[i];
      job.name = name;
      const card = boardCards.find((c) => c.jobId === job.id);
      card.title = name; card.column = column; card.manualColumn = column; card.manualColumnUntil = Date.now() + 3600000;
      card.checklists = checklists || {};
      if (folder) card.customFields = Object.assign({}, card.customFields, { jobFolder: folder });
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
const redraw = (page) => page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); renderAll(); });
const scan = async (page, sel) => {
  const AxeBuilder = require('@axe-core/playwright').default;
  return (await new AxeBuilder({ page }).include(sel).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', '));
};
const bothThemes = async (page, sel, shot) => {
  expect(await scan(page, sel)).toEqual([]);
  if (SHOTS && shot) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/' + shot + '.png' }); }
  await page.evaluate(() => toggleDarkMode());
  await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)));
  expect(await scan(page, sel)).toEqual([]);
  if (SHOTS && shot) await page.screenshot({ path: SHOTS + '/' + shot + '-dark.png' });
  await page.evaluate(() => toggleDarkMode());
};
// Copy goes through navigator.clipboard.writeText; this keeps what it was given (or refuses, to try the fallback).
const catchClipboard = (page, refuse = false) => page.evaluate((no) => {
  window.__copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied.push(t); return no ? Promise.reject(new Error('no')) : Promise.resolve(); } } });
}, refuse);
const copied = (page) => page.evaluate(() => window.__copied);
const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; });

const stops = page => page.locator('#homeGuideBody .stop');
async function openHomeStep(page, name) {
  await stops(page).filter({ hasText: name }).click();
  await page.getByRole('button', { name: 'Open ' + name, exact: true }).click();
}

for (const [width, height] of [[1920, 945], [1536, 730], [1366, 650]]) {
  test(`home: APS steps and actions fit at ${width}x${height}`, async ({ page }) => {
    await setup(page, { width, height, mock: APS_MOCK, user: 'karl' });
    await apsBoard(page);
    const home = page.locator('#homeGuideBody');
    for (const [index, count] of [7, 6, 8].entries()) {
      await stops(page).nth(index).click();
      await expect(home.locator('.rows li')).toHaveCount(count);
      await expect(home.locator('.stops')).toBeInViewport({ ratio: 1 });
      await expect(home.locator('.open')).toBeInViewport({ ratio: 1 });
      expect(await home.evaluate(el => [el, document.scrollingElement, el.querySelector('.rows')]
        .map(node => node.scrollHeight - node.clientHeight))).toEqual([0, 0, 0]);
    }
  });
}

test('home: APS numbers animate into a step and Back jumps immediately', async ({ page }) => {
  await setup(page, { before: () => {
    window.changes = [];
    window.teamSyncPicture = { start() {}, stop() {}, change: (...args) => window.changes.push(args) };
  } });
  await apsBoard(page);
  await expect(page.locator('.h3d.ready')).toBeVisible();
  await stops(page).nth(4).click();
  await page.locator('.h3d .edge.l').click();
  await page.keyboard.press('3');
  await page.keyboard.press('1');
  expect(await page.evaluate(() => window.changes)).toEqual([[4, 'forward'], [3, 'jump'], [2, 'forward'], [0, 'replay']]);
});

test('home: APS plays the latest selection when the picture finishes loading', async ({ page }) => {
  await setup(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/dist/home3d.js*', async route => {
    await gate;
    await route.fulfill({ contentType: 'application/javascript', body: `
      window.changes = [];
      window.teamSyncPicture = {
        start() {}, stop() {}, change: (...args) => window.changes.push(args)
      };` });
  });
  await apsBoard(page);
  await stops(page).nth(2).click();
  await stops(page).nth(4).click();
  release();
  await expect(page.locator('.h3d.ready')).toBeVisible();
  expect(await page.evaluate(() => window.changes)).toEqual([[4, 'forward']]);
});

test('home: APS guidance uses Board labels, real lines, Copy and keyboard navigation without WebGL', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl' });
  await apsBoard(page);
  const home = page.locator('#homeGuideBody');
  await expect(home.locator('.stop b')).toHaveText(['Bid', 'Sold', 'Design', 'Cut', 'Panel', 'Deliver', 'Billing']);
  await expect(home.locator('.stop i')).toHaveText(['1','2','3','4','5','6','7']);
  await expect(home.locator('.by')).toHaveText('Run by Karl');
  await expect(home.locator('.rows li').first()).toContainText('Plans in the Bidding folder');
  await expect(home).not.toContainText(/waiting on you|jobs|Trailside Resort|Howard Lake|Kids Haven/);
  await catchClipboard(page);
  await home.getByText('Copy', { exact: true }).click();
  expect(await copied(page)).toEqual(['New bid: [job name] for [customer]. The plans are in [where the plans are]. Bid this job and set it up.']);
  await home.locator('.edge.r').click();
  await expect(home.locator('h2')).toHaveText('Sold');
  await stops(page).nth(4).click();
  await expect(home.locator('h2')).toHaveText('Panel');
  await page.keyboard.press('ArrowLeft');
  await expect(home.locator('h2')).toHaveText('Cut');
  await page.keyboard.press('ArrowRight');
  await expect(home.locator('h2')).toHaveText('Panel');
  await stops(page).first().click();
  await bothThemes(page, '#homeGuideBody', 'home');
});

test('home: missing APS steps keep the map, full APS uses custom labels and reuses its canvas', async ({ page }) => {
  await setup(page, { mock: APS_MOCK });
  await apsBoard(page, { columns: APS_COLUMNS.slice(0, 6) });
  await expect(stations(page)).toHaveCount(6);
  await expect(page.locator('#homeGuideBody canvas')).toHaveCount(0);
  const columns = APS_COLUMNS.map(c => c.id === 'cut' ? { ...c, label: 'Cut lumber' } : c);
  await apsBoard(page, { columns });
  await stops(page).nth(3).click();
  await expect(page.locator('#homeGuideBody h2')).toHaveText('Cut lumber');
  const canvas = await page.locator('#homeGuideBody canvas').elementHandle();
  await chooseStep(page, 'cut');
  await page.locator('#brandHomeBtn').click();
  await expect(page.locator('#homeGuideBody canvas')).toHaveCount(1);
  expect(await canvas.evaluate(c => c === document.querySelector('#homeGuideBody canvas'))).toBe(true);
});

test('home: Open takes you to its step\'s home page: the area\'s first page for Design, Cut, Panel and Deliver, the step page for Bid, Sold and Billing', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, bunks: true });
  await apsBoard(page);
  for (const [name, panel, area] of [['Design', 'dtoday', 'design'], ['Cut', 'ctoday', 'cut'], ['Panel', 'ptoday', 'panel'], ['Deliver', 'pdeliver', 'deliver']]) {
    await page.locator('#brandHomeBtn').click();
    await openHomeStep(page, name);
    await expect(page.locator('#panel-' + panel)).toHaveClass(/active/);
    await expect(page.locator('#area-production')).toHaveClass(/active/);
    await expect(page.locator('#appNavNotch .active')).toHaveAttribute('data-step', area);
    await expect(page.locator('#appNavPage')).toHaveText(name);
  }
  for (const [name, n] of [['Bid', '1'], ['Sold', '2'], ['Billing', '7']]) {
    await page.locator('#brandHomeBtn').click();
    await openHomeStep(page, name);
    await expect(page.locator('#panel-step')).toHaveClass(/active/);
    await expect(page.locator('#appNavPage')).toHaveText(name);
    await expect(page.locator('#stepBody .sh-num')).toHaveText(n);
    await expect(page.locator('#appNavNotch .active')).toHaveAccessibleName(name);
    await expect(page.locator('#area-production')).toHaveClass(/active/);
    await expect(page.locator('#appNavNotch .nav-tab:visible')).toHaveCount(7);
    await expect(page.locator('#jobRailToggleBtn')).toBeVisible();
    await expect(page.locator('#jobChatToggleBtn')).toBeVisible();
  }
  await expect(page.locator('#homeGuideBody canvas')).toHaveCount(1);
  // the logo goes Home from a step page; an area button opens its area as always
  await page.locator('#brandHomeBtn').click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await openHomeStep(page, 'Sold');
  await chooseStep(page, 'cut');
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  // Generic steps now belong to Production.
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Bid');
  expect(await page.evaluate(() => localStorage.getItem('teamsync_area_v1'))).toBe('production');
});

test("home: Reid's and Dwight's moves read as theirs on the step pages", async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'dwight' });
  await apsBoard(page);
  await openHomeStep(page, 'Cut');
  await expect(shRow(page, 'ctoday', 'Highland').locator('.sh-who')).toHaveText('Your move');
  await expect(shRow(page, 'ctoday', 'Highland').locator('.sh-who')).toHaveClass(/sh-who-you/);
  await expect(shRow(page, 'ctoday', 'Highland').locator('.sh-do')).toHaveText('Check the lumber is on hand');
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Panel');
  await expect(shRow(page, 'ptoday', 'Howard Lake').locator('.sh-who')).toHaveText("Reid's move");
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Design');
  await expect(shRow(page, 'dtoday', 'Highland 3').locator('.sh-who')).toHaveText("Karl's move");
  await expect(shRow(page, 'dtoday', 'Highland 3').locator('.sh-who')).not.toHaveClass(/sh-who-you/);
});

test("step home: Design in look A: the number, name and line; each job's bars, how far it is and the next move with its action", async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl' });
  await apsBoard(page);
  await catchClipboard(page);
  await openHomeStep(page, 'Design');
  await expect(page.locator('#appNavNotch [data-step].active')).toHaveAccessibleName('Design');
  await expect(page.locator('#tab-dtoday')).toHaveAttribute('title', 'Design');
  // the head: a big number, the name, one line; no buttons for Design
  const head = page.locator('#dtodayBody .sh-head');
  await expect(head.locator('.sh-num')).toHaveText('3');
  await expect(head.locator('.sh-title')).toHaveText('Step 3, Design');
  await expect(head.locator('.sh-line')).toHaveText('Draw the walls, check them, and release them to the shop.');
  await expect(head.locator('.sh-btn')).toHaveCount(0);
  // the jobs in Design, soonest Cut first; one is late
  await expect(shRows(page, 'dtoday').locator('.sh-left > .sh-name')).toHaveText(['Highland 3', 'Chad Hendrickson', 'Modern Roots']);
  const hl = shRow(page, 'dtoday', 'Highland 3');
  await expect(hl.locator('.sh-meta .sh-late')).toHaveText(/^Cut was to start /);
  await expect(hl.locator('.sh-bars i')).toHaveCount(8);
  await expect(hl.locator('.sh-bars i.d')).toHaveCount(7);
  await expect(hl.locator('.sh-bars i').nth(7)).toHaveClass('n');
  await expect(hl.locator('.sh-on')).toHaveText('7 of 8 done · now on Karl released it to the shop');
  // Karl's item, Karl signed in: his move, the tick right there
  await expect(hl.locator('.sh-who')).toHaveText('Your move');
  await expect(hl.locator('.sh-do')).toHaveText('Release it to the shop');
  await expect(hl.locator('.sh-hint')).toHaveText('Nothing is cut until you say so.');
  await expect(hl.locator('.sh-next .sh-tick')).toHaveText('Karl released it to the shop');
  await expect(hl.locator('.sh-next .sh-btn')).toHaveCount(0);   // no job folder on this one
  // Claude's item: the exact words, Copy, where to paste them
  const chad = shRow(page, 'dtoday', 'Chad Hendrickson');
  await expect(chad.locator('.sh-on')).toHaveText('5 of 8 done · now on Elevation sheets');
  await expect(chad.locator('.sh-who')).toHaveText("Claude's move");
  await expect(chad.locator('.sh-do')).toHaveText('Ask Claude for the elevation sheets');
  await expect(chad.locator('.sh-say')).toHaveText('Make the elevation sheets for Chad Hendrickson.');
  await expect(chad.locator('.sh-where')).toHaveText('Paste it to Claude on the office computer.');
  await expect(chad.locator('.sh-next input')).toHaveCount(0);
  await chad.locator('.sh-copy').click();
  expect(await copied(page)).toEqual(['Make the elevation sheets for Chad Hendrickson.']);
  await expect(chad.locator('.sh-copy')).toHaveText('Copied');
  // Karl's design item with a job folder: Open the job folder
  const mr = shRow(page, 'dtoday', 'Modern Roots');
  await expect(mr.locator('.sh-do')).toHaveText('Frame the walls in Vertex');
  await expect(mr.locator('.sh-hint')).toHaveText('The import and the header list are in the job folder.');
  await expect(mr.locator('.sh-next a.sh-btn')).toHaveText('Open the job folder');
  await expect(mr.locator('.sh-next a.sh-btn')).toHaveAttribute('href', FOLDER);
  await expect(mr.locator('.sh-next a.sh-btn')).toHaveAttribute('target', '_blank');
  // coming from Sold
  const coming = page.locator('#dtodayBody .sh-coming');
  await expect(coming.locator('.sh-cap')).toHaveText('Coming from Sold');
  await expect(coming.locator('.sh-coming-row .sh-name')).toHaveText('River Links');
  await expect(coming.locator('.sh-coming-sub')).toHaveText(/^3 of 6 done · cut starts /);
  await expect(coming.locator('.sh-coming-pct')).toHaveText('50%');
  // The desktop sequence stays visible while the detailed instructions are folded.
  await expect(page.locator('#dtodayBody .sh-outline')).toBeVisible();
  const how = page.locator('#dtodayBody .sh-how');
  await expect(how.locator('summary')).toHaveText('How Design works, start to finish');
  await expect(how).not.toHaveAttribute('open', '');
  await expect(page.locator('#dtodayBody .sh-finish')).toContainText('then it moves to Cut');
  await how.locator('summary').click();
  await expect(page.locator('#dtodayBody .sh-outline')).toBeHidden();
  await expect(how.locator('.sh-facts')).toBeVisible();
  await how.locator('summary').click();
  await expect(page.locator('#dtodayBody .hg-ask, #dtodayBody [data-field]')).toHaveCount(0);   // no "Tell Claude" box: each job's next move says it
  await bothThemes(page, '#dtodayBody', 'design');
  // the tick in the next move ticks that item: the job is all done, and when Cut starts shows
  await hl.locator('.sh-next .sh-tick input').click();
  expect(await page.evaluate(() => boardCards.find((c) => c.title === 'Highland 3').checklists.design.filter((i) => i.done).length)).toBe(8);
  const hlDone = shRow(page, 'dtoday', 'Highland 3');
  await expect(hlDone.locator('.sh-do')).toHaveText('All done');
  await expect(hlDone.locator('.sh-hint')).toHaveText(/^Cut starts /);
  await expect(hlDone.locator('.sh-who, .sh-next input')).toHaveCount(0);
  await expect(hlDone.locator('.sh-on')).toHaveText('8 of 8 done');
});

test('step home: the whole checklist opens under a row to tick any item; it stays open on a redraw; the name opens the card window and the page follows', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl' });
  const ids = await apsBoard(page);
  await openHomeStep(page, 'Design');
  const mr = () => shRow(page, 'dtoday', 'Modern Roots');
  await expect(mr().locator('.sh-prog')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#dtodayBody .sh-item')).toHaveCount(0);   // rows start closed
  await mr().locator('.sh-prog').click();
  await expect(mr().locator('.sh-prog')).toHaveAttribute('aria-expanded', 'true');
  await expect(mr().locator('.sh-item')).toHaveCount(8);
  await expect(mr().locator('.sh-item.done')).toHaveCount(2);
  await expect(mr().locator('.sh-item span')).toHaveText(DESIGN_LIST);
  // tick any item: here the fourth, ahead of the current one
  await mr().locator('.sh-item', { hasText: 'Panel review' }).locator('input').check();
  await expect(mr().locator('.sh-on')).toHaveText('3 of 8 done · now on Vertex design (import)');
  await expect(mr().locator('.sh-bars i.d')).toHaveCount(3);
  expect(await page.evaluate((id) => boardCards.find((c) => String(c.id) === id).checklists.design.filter((i) => i.done).map((i) => i.id).sort(), ids['Modern Roots'])).toEqual(['d1', 'd2', 'd4']);
  await expect(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-item')).toHaveCount(0);   // the other rows stay closed
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/design-checklist-open.png' }); }
  // a redraw (a new snapshot) keeps it open
  await redraw(page);
  await expect(mr().locator('.sh-item')).toHaveCount(8);
  // the name opens the card window; a rename there shows when it closes, the row still open
  await mr().locator('.sh-left > .sh-name').click();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);
  await expect(page.locator('#c_title')).toHaveValue('Modern Roots');
  await page.locator('#c_title').fill('Modern Roots Lofts');
  await page.locator('#cardCloseBtn').click();
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  await expect(shRow(page, 'dtoday', 'Modern Roots Lofts').locator('.sh-item')).toHaveCount(8);
  // coming from Sold: its name opens its card too
  await page.locator('#dtodayBody .sh-coming .sh-name').click();
  await expect(page.locator('#c_title')).toHaveValue('River Links');
  await page.keyboard.press('Escape');
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  // the bars close it again
  await shRow(page, 'dtoday', 'Modern Roots Lofts').locator('.sh-prog').click();
  await expect(page.locator('#dtodayBody .sh-item')).toHaveCount(0);
});

test('step home: the next move for every kind: someone else\'s, runs by itself, an item not in the table, Claude\'s other words; a viewer cannot tick', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, bunks: true });   // signed in as testadmin, who owns no step
  await apsBoard(page);
  await catchClipboard(page);
  // Karl's items read as his for anyone else; no tick of their own is hidden from an editor
  await openHomeStep(page, 'Design');
  const hl = shRow(page, 'dtoday', 'Highland 3');
  await expect(hl.locator('.sh-who')).toHaveText("Karl's move");
  await expect(hl.locator('.sh-next .sh-tick input')).toBeEnabled();
  // runs by itself: one line, no action
  await page.evaluate(() => { boardCards.find((c) => c.title === 'Modern Roots').checklists = { design: [{ id: 'd1', text: 'Submittals in', done: true }] }; });
  await redraw(page);
  const mr = shRow(page, 'dtoday', 'Modern Roots');
  await expect(mr.locator('.sh-who')).toHaveText('Runs by itself');
  await expect(mr.locator('.sh-who')).toHaveClass(/sh-who-auto/);
  await expect(mr.locator('.sh-do')).toHaveText('Headers get sized');
  await expect(mr.locator('.sh-where')).toHaveText('This one runs by itself. Nothing to do here.');
  await expect(mr.locator('.sh-next input, .sh-next .sh-btn, .sh-next .sh-copy')).toHaveCount(0);
  // Claude's item "Bunks and trucks planned": the general words, and the Bunk Organizer is right there
  await page.evaluate(() => { boardCards.find((c) => c.title === 'Chad Hendrickson').checklists = { design: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'].map((id) => ({ id, text: id, done: true })) }; });
  await redraw(page);
  const chad = shRow(page, 'dtoday', 'Chad Hendrickson');
  await expect(chad.locator('.sh-do')).toHaveText('Ask Claude to plan the bunks and trucks');
  await expect(chad.locator('.sh-say')).toHaveText("What's next on Chad Hendrickson?");
  await chad.locator('.sh-next .sh-btn', { hasText: 'Bunk Organizer' }).click();
  await expect(page.locator('#panel-bunks')).toHaveClass(/active/);
  // Panel review: its own words
  await chooseStep(page, 'design');
  await page.evaluate(() => { boardCards.find((c) => c.title === 'Chad Hendrickson').checklists = { design: ['d1', 'd2', 'd3'].map((id) => ({ id, text: id, done: true })) }; });
  await redraw(page);
  await expect(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-say')).toHaveText('Review the panels for Chad Hendrickson.');
  // someone else's: Dwight's on Cut; an item not in the table shows its own words and no hint
  await page.evaluate(() => { BOARD_COLUMNS.find((c) => c.id === 'cut').defaultChecklist.unshift({ id: 'c0', text: 'Sweep the saw room' }); });
  await chooseStep(page, 'cut');
  const saw = shRow(page, 'ctoday', 'Highland');
  await expect(saw.locator('.sh-who')).toHaveText("Dwight's move");
  await expect(saw.locator('.sh-on')).toHaveText('1 of 4 done · now on Sweep the saw room');
  await expect(saw.locator('.sh-do')).toHaveText('Sweep the saw room');
  await expect(saw.locator('.sh-hint')).toHaveCount(0);
  await expect(saw.locator('.sh-next .sh-tick')).toHaveText('Sweep the saw room');
  // Cut shows what each saw is on, and the saws' percent on each job
  await expect(page.locator('#ctodayBody .sh-status .sh-stat')).toHaveText(['Saw 1: Highland, 31%, last cut today 2:05 PM', 'Saw 2: Sawatzke, 60%, last cut today 1:40 PM']);
  await expect(saw.locator('.sh-meta')).toContainText('31% cut');
  await expect(shRow(page, 'ctoday', 'Sawatzke').locator('.sh-meta .sh-late')).toHaveText(/^was due /);
  // Panel: the feet in one line; Mark panels built beside Reid's walls item, opening the Built page on that job
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Panel');
  await expect(page.locator('#ptodayBody .sh-status')).toHaveText('412 ft built today1,151 ft this week');
  const hw = shRow(page, 'ptoday', 'Howard Lake');
  await expect(hw.locator('.sh-meta')).toContainText('41% built');
  await expect(hw.locator('.sh-do')).toHaveText('Build the interior walls');
  await hw.locator('.sh-next .sh-btn', { hasText: 'Mark panels built' }).click();
  await expect(page.locator('#panel-built')).toHaveClass(/active/);
  await expect(page.locator('#builtJob')).toHaveValue('p1|job-8');
  // Deliver: Trucks planned has the Bunk Organizer beside its tick
  await chooseStep(page, 'deliver');
  const jw = shRow(page, 'pdeliver', 'Jim Weber');
  await expect(jw.locator('.sh-do')).toHaveText('Plan the trucks');
  await expect(jw.locator('.sh-next .sh-btn')).toHaveText('Bunk Organizer');
});

test('step home: a viewer sees the next move but its boxes are off', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, role: 'viewer' });
  await apsBoard(page);
  await page.evaluate(() => { const c = boardCards.find((x) => x.title === 'Highland 3'); c.customFields = Object.assign({}, c.customFields, { members: ['testadmin'] }); });   // a viewer sees the jobs they are on
  await redraw(page);
  await openHomeStep(page, 'Design');
  await expect(shRow(page, 'dtoday', 'Highland 3').locator('.sh-next .sh-tick input')).toBeDisabled();
  await shRow(page, 'dtoday', 'Highland 3').locator('.sh-prog').click();
  await expect(shRow(page, 'dtoday', 'Highland 3').locator('.sh-item input').first()).toBeDisabled();
});

test("step page: Bid in Production, Bid a new job opens what to tell Claude: the fields build the words, Copy puts the exact words on the clipboard; each job's next move", async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl' });
  await apsBoard(page);
  await catchClipboard(page);
  await openHomeStep(page, 'Bid');
  await expect(page.locator('#panel-step')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Bid');
  const head = page.locator('#stepBody .sh-head');
  await expect(head.locator('.sh-num')).toHaveText('1');
  await expect(head.locator('.sh-line')).toHaveText('Price the job and send the customer a proposal.');
  await expect(head.locator('.sh-btn')).toHaveText(['Bid a new job']);   // the only button in the head
  // the jobs: Trailside waits on Karl's look at the price, with its job folder right there; Kuepers on Claude
  const ts = shRow(page, 'step', 'Trailside Resort');
  await expect(ts.locator('.sh-on')).toHaveText('5 of 7 done · now on Karl approved the price');
  await expect(ts.locator('.sh-who')).toHaveText('Your move');
  await expect(ts.locator('.sh-do')).toHaveText('Look over the price');
  await expect(ts.locator('.sh-next a.sh-btn')).toHaveText('Open the job folder');
  await expect(ts.locator('.sh-next .sh-tick')).toHaveText('Karl approved the price');
  const kp = shRow(page, 'step', 'Kuepers 2a');
  await expect(kp.locator('.sh-who')).toHaveText("Claude's move");
  await expect(kp.locator('.sh-do')).toHaveText('Ask Claude for the takeoff');
  await expect(kp.locator('.sh-say')).toHaveText("What's next on Kuepers 2a?");
  await expect(page.locator('#stepBody .sh-coming')).toHaveCount(0);   // the first step: nothing comes before it
  await expect(page.locator('#stepBody .sh-how summary')).toHaveText('How Bid works, start to finish');
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/bid.png' }); }
  // Bid a new job: the walkthrough opens beside the guide, above the jobs
  const open = head.locator('.sh-btn');
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  const walk = page.locator('#sh-walk');
  await expect(walk).toBeVisible();
  await expect(head.locator('.sh-btn')).toHaveAttribute('aria-expanded', 'true');
  expect((await box(walk)).x).toBeGreaterThan((await box(head)).r);
  expect((await box(walk)).b).toBeLessThan((await box(page.locator('#stepBody .sh-jobs'))).y + 1);
  await expect(walk.locator('h3')).toHaveText('Bid a new job · what to tell Claude');
  await expect(walk.locator('h4')).toHaveText(['1 · Have ready', '2 · Tell Claude', '3 · What Claude does next', '4 · Your part']);
  await expect(walk.locator('.sh-ready p')).toHaveText('The plan set (PDF) saved on the office computer, the job name and the customer.');
  await expect(page.locator('#sh-f-bid-job')).toBeFocused();
  await expect(walk.locator('.sh-field label')).toHaveText(['Job name', 'Customer', 'Where the plans are']);
  await expect(page.locator('#sh-f-bid-where')).toHaveAttribute('placeholder', 'my Downloads folder');
  const say = page.locator('#sh-say-bid');
  await expect(say).toHaveText('New bid: [job name] for [customer]. The plans are in [where the plans are]. Bid this job and set it up.');
  await expect(say.locator('.sh-blank')).toHaveCount(3);
  await page.locator('#sh-f-bid-job').fill('Lakeview Lofts');
  await page.locator('#sh-f-bid-cust').fill('Bluestem Homes');
  await page.locator('#sh-f-bid-where').fill('my Downloads folder.');
  const words = 'New bid: Lakeview Lofts for Bluestem Homes. The plans are in my Downloads folder. Bid this job and set it up.';
  await expect(say).toHaveText(words);
  await expect(page.locator('#sh-f-bid-where')).toBeFocused();   // typing redraws nothing else
  await expect(walk.locator('.sh-walk-col').nth(2).locator('li')).toHaveText(BID_LIST.slice(0, 5));
  await expect(walk.locator('.sh-walk-col').nth(3).locator('li')).toHaveText(['Karl approved the price', 'Proposal sent to the customer']);
  await expect(walk.locator('p.sh-where')).toHaveText('Open Claude on the office computer, paste it, and press Enter.');
  await walk.locator('.sh-copy').click();
  expect(await copied(page)).toEqual([words]);
  await expect(walk.locator('.sh-copy')).toHaveText('Copied');
  await expect(walk.locator('.sh-copy')).toHaveText('Copy', { timeout: 4000 });
  await bothThemes(page, '#stepBody', 'bid-walk');
  // a redraw (a new snapshot) keeps the walkthrough open and what was typed
  await redraw(page);
  await expect(page.locator('#sh-walk')).toBeVisible();
  await expect(page.locator('#sh-f-bid-cust')).toHaveValue('Bluestem Homes');
  await expect(page.locator('#sh-say-bid')).toHaveText(words);
  // a refused clipboard: the words are selected, to copy by hand
  await catchClipboard(page, true);
  await page.locator('#sh-walk .sh-copy').click();
  await expect(page.locator('#sh-walk .sh-copy')).toHaveText('Press Ctrl+C');
  expect(await page.evaluate(() => String(window.getSelection()))).toBe(words);
  // Close closes it; the focus goes back to the button; opened again, what was typed is still there
  await page.locator('#sh-walk .sh-btn', { hasText: 'Close' }).click();
  await expect(page.locator('#sh-walk')).toHaveCount(0);
  await expect(head.locator('.sh-btn')).toBeFocused();
  await expect(head.locator('.sh-btn')).toHaveAttribute('aria-expanded', 'false');
  await head.locator('.sh-btn').click();
  await expect(page.locator('#sh-f-bid-job')).toHaveValue('Lakeview Lofts');
  // the tick for Karl's item ticks it
  await shRow(page, 'step', 'Trailside Resort').locator('.sh-next .sh-tick input').click();
  await expect(shRow(page, 'step', 'Trailside Resort').locator('.sh-do')).toHaveText('Send the proposal to the customer');
  expect(await page.evaluate(() => boardCards.find((c) => c.title === 'Trailside Resort').checklists.bid.filter((i) => i.done).length)).toBe(6);
});

test('step page: Sold has Mark a job sold (the job picked from Bid), coming from Bid; Billing has its jobs and the hours words; another step closes the walkthrough', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl' });
  await apsBoard(page);
  await catchClipboard(page);
  await openHomeStep(page, 'Sold');
  await expect(page.locator('#appNavPage')).toHaveText('Sold');
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/sold.png' }); }
  await page.locator('#stepBody .sh-head .sh-btn', { hasText: 'Mark a job sold' }).click();
  const walk = page.locator('#sh-walk');
  await expect(walk.locator('h3')).toHaveText('Mark a job sold · what to tell Claude');
  const pick = page.locator('#sh-f-sold-job');
  await expect(pick).toBeFocused();
  await expect(pick.locator('option')).toHaveText(['Pick a job', 'Kuepers 2a', 'Trailside Resort']);
  await expect(page.locator('#sh-say-sold')).toHaveText('[job] sold. Assign a P.O. and set up the job.');
  await pick.selectOption('Trailside Resort');
  await expect(page.locator('#sh-say-sold')).toHaveText('Trailside Resort sold. Assign a P.O. and set up the job.');
  await walk.locator('.sh-copy').click();
  expect(await copied(page)).toEqual(['Trailside Resort sold. Assign a P.O. and set up the job.']);
  await expect(walk.locator('.sh-walk-col').nth(3)).toContainText('Nothing on this list.');
  // River Links in Sold: Claude's move; coming from Bid
  await expect(shRow(page, 'step', 'River Links').locator('.sh-on')).toHaveText('3 of 6 done · now on DWG of the plans');
  await expect(shRow(page, 'step', 'River Links').locator('.sh-say')).toHaveText("What's next on River Links?");
  await expect(page.locator('#stepBody .sh-coming .sh-cap')).toHaveText('Coming from Bid');
  await expect(page.locator('#stepBody .sh-coming .sh-name')).toHaveText(['Trailside Resort', 'Kuepers 2a']);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/sold-walk.png' }); }
  // Billing: no head button; the hours words; Kids Haven waits on Karl's invoice
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Billing');
  await expect(page.locator('#sh-walk')).toHaveCount(0);
  await expect(page.locator('#stepBody .sh-head .sh-btn')).toHaveCount(0);
  await expect(page.locator('#stepBody .sh-num')).toHaveText('7');
  await expect(shRows(page, 'step')).toHaveCount(6);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/billing.png' }); }
  await expect(shRow(page, 'step', 'Primrose').locator('.sh-say')).toHaveText('Check the real hours against the bid for Primrose.');
  await shRow(page, 'step', 'Primrose').locator('.sh-copy').click();
  expect((await copied(page)).slice(-1)).toEqual(['Check the real hours against the bid for Primrose.']);
  await expect(shRow(page, 'step', 'Kids Haven').locator('.sh-do')).toHaveText('Send the invoice');
  await expect(shRow(page, 'step', 'Kids Haven').locator('.sh-hint')).toHaveText('Bludorn Builders jobs skip this.');
  await expect(page.locator('#stepBody .hg-ask, #stepBody [data-field]')).toHaveCount(0);   // no "Tell Claude" box
  await expect(page.locator('#stepBody .sh-coming .sh-cap')).toHaveText('Coming from Deliver');
  // the fold: how Billing works; it stays open on a redraw
  await page.locator('#stepBody .sh-how summary').click();
  await expect(page.locator('#stepBody .sh-how .sh-facts dd')).toHaveText(['Karl', 'The job is delivered', 'The invoice is sent']);
  await expect(page.locator('#stepBody .sh-how .sh-steps b')).toHaveText(['Real hours checked against the bid', 'Invoice sent']);
  await expect(page.locator('#stepBody .sh-how .sh-chip')).toHaveText(['Claude', 'Karl']);
  // the browser tells the page a fold was opened a moment later
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await redraw(page);
  await expect(page.locator('#stepBody .sh-how')).toHaveAttribute('open', '');
  // the Sold walkthrough is closed after going to another step; the job picked is kept
  await page.locator('#brandHomeBtn').click();
  await openHomeStep(page, 'Sold');
  await expect(page.locator('#sh-walk')).toHaveCount(0);
  await page.locator('#stepBody .sh-head .sh-btn').click();
  await expect(page.locator('#sh-f-sold-job')).toHaveValue('Trailside Resort');
  // no jobs in a step: one plain line
  await page.evaluate(() => boardCards.filter((c) => c.column === 'sold').forEach((c) => { c.column = 'design'; c.manualColumn = 'design'; }));
  await redraw(page);
  await expect(page.locator('#stepBody .sh-work > .sh-none')).toHaveText('No jobs in Sold right now.');
});

test('step homes: each step at 1366 and the Design home and Home on a phone: no sideways scroll, rows stack', async ({ page }) => {
  await setup(page, { mock: APS_MOCK, user: 'karl', bunks: true });
  await apsBoard(page);
  for (const name of ['Cut', 'Panel', 'Deliver']) {
    await page.locator('#brandHomeBtn').click();
    await openHomeStep(page, name);
    await expect(page.locator('.tab-panel.active .sh-num')).toBeVisible();
    expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
    if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: SHOTS + '/' + name.toLowerCase() + '.png' }); }
  }
  // the row: name on the left, the next move on the right, at 1366
  await chooseStep(page, 'design');
  const left = await box(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-left'));
  const right = await box(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-next'));
  expect(right.x).toBeGreaterThan(left.r);
  expect(Math.abs(right.y - left.y)).toBeLessThan(4);
  // a phone
  await page.setViewportSize({ width: 390, height: 780 });
  await page.evaluate(() => setMobileView('dtoday'));
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'dtoday');
  await expect(page.locator('#dtodayBody .sh-outline')).toBeHidden();
  await expect(page.locator('#dtodayBody .sh-how summary')).toBeVisible();
  const l2 = await box(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-left'));
  const r2 = await box(shRow(page, 'dtoday', 'Chad Hendrickson').locator('.sh-next'));
  expect(r2.y).toBeGreaterThan(l2.b - 1);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  for (const b of await page.locator('#dtodayBody .sh-copy, #dtodayBody .sh-tick, #dtodayBody .sh-prog').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))) {
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.right).toBeLessThanOrEqual(390);
  }
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/design-phone.png' }); await page.screenshot({ path: SHOTS + '/design-phone-full.png', fullPage: true }); }
  // Home on a phone: seven tap targets on a single track
  await page.evaluate(() => setMobileView('home'));
  const ys = await stops(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), h: r.height, right: r.right }; }));
  for (let i = 1; i < ys.length; i++) expect(ys[i].y).toBe(ys[i - 1].y);
  for (const s of ys) { expect(s.h).toBeGreaterThanOrEqual(44); expect(s.right).toBeLessThanOrEqual(390); }
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/home-phone.png' }); }
  await openHomeStep(page, 'Billing');
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'step');
  await expect(page.locator('#panel-step')).toHaveClass(/active/);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  await page.evaluate(() => setMobileView('home'));
  await openHomeStep(page, 'Panel');
  await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'ptoday');
});

test("home and step pages on a Board that is not APS's: \"How a job runs\", every column a step; its page has the column's jobs, checklist and assignee, no Claude anywhere", async ({ page }) => {
  await setup(page, { built: false, user: 'karl' });
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#homeGuideBody .hg-lead h2')).toHaveText('How a job runs');
  await expect(page.locator('#homeGuideBody .hg-lead p')).toHaveText('Five steps, bid to invoiced. Click a step to open its page.');
  await expect(stations(page).locator('.hg-stn-name')).toHaveText(['Bid', 'Scheduled', 'Active', 'Complete', 'Invoiced']);
  await expect(stations(page).locator('.hg-plain-icon')).toHaveCount(5);
  await expect(page.locator('#homeGuideBody')).not.toContainText('Claude');
  expect(await scan(page, '#homeGuideBody')).toEqual([]);
  // a checklist with an item APS knows and one it does not, sent to Karl
  await page.evaluate(() => {
    const c = BOARD_COLUMNS[1];
    c.defaultChecklist = [{ id: 'x1', text: 'Plans in the Bidding folder' }, { id: 'x2', text: 'Crew booked' }];
    c.checklistAssigneeOverride = 'karl';
    cachedUserRoster = [{ username: 'karl', displayName: 'Karl Hedrickson', isLead: true }];
    boardCards.slice(0, 2).forEach((card) => { card.column = c.id; card.manualColumn = c.id; card.manualColumnUntil = Date.now() + 3600000; });
  });
  await redraw(page);
  await expect(station(page, 'Scheduled').locator('.hg-stn-you')).toHaveText(/waiting on you$/);
  await station(page, 'Scheduled').click();
  await expect(page.locator('#panel-step')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Scheduled');
  await expect(page.locator('#stepBody .sh-num')).toHaveText('2');
  await expect(page.locator('#stepBody .sh-line')).toHaveCount(0);   // no one-liner for a column APS does not know
  await expect(page.locator('#stepBody .sh-head .sh-btn')).toHaveCount(0);
  const row = shRows(page, 'step').first();
  await expect(row.locator('.sh-on')).toHaveText('0 of 2 done · now on Plans in the Bidding folder');
  await expect(row.locator('.sh-who')).toHaveText('Your move');
  await expect(row.locator('.sh-do')).toHaveText('Plans in the Bidding folder');   // its own words, not APS's
  await expect(row.locator('.sh-hint, .sh-say')).toHaveCount(0);
  await expect(row.locator('.sh-next .sh-tick')).toHaveText('Plans in the Bidding folder');
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: SHOTS + '/default-board-step.png' }); }
  await page.locator('#stepBody .sh-how summary').click();
  await expect(page.locator('#stepBody .sh-how .sh-facts dt')).toHaveText(['Owner', 'Next on the Board']);
  await expect(page.locator('#stepBody .sh-how small')).toHaveCount(0);
  await expect(page.locator('#stepBody')).not.toContainText('Claude');
  expect(await scan(page, '#stepBody')).toEqual([]);
  // the last column: nothing comes after it; a column with no checklist says so
  await page.locator('#brandHomeBtn').click();
  await station(page, 'Invoiced').click();
  await expect(page.locator('#appNavPage')).toHaveText('Invoiced');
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
    if (area === 'sched' || area === 'lumber') await page.locator('#area-' + area).click();
    else await chooseStep(page, area);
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
  await chooseStep(page, 'cut');
  await expect(page.locator('#tab-jobchat')).toBeVisible();
});

test("tour and help: the tour walks to the end on Scheduling (Job Chat and the TeamSync name included); Help tells what Home (the map) and a step's page are, and Job Chat", async ({ page }) => {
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
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('the map of how a job runs');
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('Click a step to open its page.');
  await expect(page.locator('#helpPanel')).not.toContainText('widget');
  await expect(page.locator('#helpPanel')).not.toContainText('Tell Claude');
  await expect(page.locator('#helpPanel .help-section[data-section="chat"] summary')).toHaveText('Job Chat');
  await page.locator('#helpBtn').click();
  // Help on a step's page opens its section
  await chooseStep(page, 'design');
  await page.locator('#helpBtn').click();
  await expect(page.locator('#helpPanel .help-section[open] summary')).toHaveText("A step's page");
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('Production');
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText('Your move');
  await expect(page.locator('#helpPanel .help-section[open]')).toContainText("Claude's move");
});

test('header: the TeamSync name goes to Home from any area, looking as it did', async ({ page }) => {
  await setup(page);
  await stages(page, ALL_STAGES, ALL_PLAN);
  const brand = page.locator('#brandHomeBtn');
  await expect(brand).toHaveAccessibleName('TeamSync, go to Home');
  expect(Math.round((await brand.boundingBox()).height)).toBe(28);
  expect(await brand.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');
  await chooseStep(page, 'cut');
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

test('header: three areas fit at 1366 and at 1000 wide; Deliver and Panel have separate pages', async ({ page }) => {
  await setup(page, { bunks: true });
  await expect(page.locator('#tab-pdeliver')).toHaveJSProperty('hidden', true);   // no Deliver stage yet
  await stages(page, ALL_STAGES, ALL_PLAN);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveText(['Scheduling', 'Production', 'Lumber']);
  const fits = () => page.evaluate(() => {
    const rail = document.getElementById('areaRail').getBoundingClientRect();
    const right = document.querySelector('.app-nav-right').getBoundingClientRect();
    return Array.from(document.querySelectorAll('#areaRail .area-btn:not([hidden])')).every((b) => { const r = b.getBoundingClientRect(); return r.left >= rail.left - 1 && r.right <= rail.right + 1 && r.right <= right.left; });
  });
  expect(await fits()).toBe(true);
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/header-1366.png', clip: { x: 0, y: 0, width: 1366, height: 120 } }); }
  await chooseStep(page, 'deliver');
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
  await expect(page.locator('#appNavNotch [data-step].active')).toHaveAccessibleName('Deliver');
  await expect(page.locator('#appNavPage')).toHaveText('Deliver');
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: SHOTS + '/deliver-area.png' }); }
  await chooseStep(page, 'panel');
  await expect(page.locator('#stepPages button:visible')).toHaveText(['Panel', 'Built', 'Bunk Organizer']);
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  await page.setViewportSize({ width: 1000, height: 760 });
  await expect.poll(fits).toBe(true);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/header-1000.png', clip: { x: 0, y: 0, width: 1000, height: 120 } });
  expect(await fits()).toBe(true);
  expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  // the area buttons stay where they were whatever page is open
  const x = async () => (await page.locator('#area-lumber').boundingBox()).x;
  const lumberX = await x();
  await page.locator('#tab-bunks').click();
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  await expect(page.locator('#stepPages .active')).toHaveText('Bunk Organizer');
  expect(await x()).toBe(lumberX);
  await page.locator('#area-sched').click();
  expect(await x()).toBe(lumberX);
});

test('areas on a phone: the strip holds three areas and the page does not scroll sideways', async ({ page }) => {
  await setup(page, { width: 390, height: 780 });
  await stages(page, ALL_STAGES, ALL_PLAN);
  await expect(page.locator('#areaRail .area-btn:visible')).toHaveCount(3);
  await chooseStep(page, 'deliver');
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

const stepNames = ['Bid', 'Sold', 'Design', 'Cut', 'Panel', 'Deliver', 'Billing'];
const pictureNames = page => page.locator('#appNavNotch [data-step]:visible').evaluateAll(buttons => buttons.map(b => b.title));

test('Production follows job order, remembers the step and keeps the right picture on Saws', async ({ page }) => {
  await setup(page, { reload: true });
  await apsBoard(page, { plan: [] });
  await page.locator('#area-production').click();
  expect(await pictureNames(page)).toEqual(stepNames);
  const pictures = page.locator('#appNavNotch [data-step]:visible');
  await expect(pictures.locator('svg')).toHaveCount(7);
  await expect(pictures).toHaveText(stepNames.map(() => ''));
  const positions = await pictures.evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().top));
  expect(positions.every((y, i) => !i || y > positions[i - 1])).toBe(true);
  await expect(page.locator('#stepPrev')).toBeHidden();
  await page.locator('#stepNext').click();
  await expect(page.locator('#appNavPage')).toHaveText('Sold');
  await page.locator('#area-sched').click();
  await page.locator('#area-production').click();
  await expect(page.locator('#tab-sold')).toHaveClass(/active/);
  await page.locator('#tab-sold').click();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await page.locator('#area-production').click();
  await page.locator('#tab-ctoday').click();
  await page.locator('#tab-csaws').click();
  await expect(page.locator('#tab-ctoday')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('#stepPrev')).toHaveAccessibleName(/Previous step.*Design/);
  await expect(page.locator('#stepNext')).toHaveAccessibleName(/Next step.*Panel/);
  await page.locator('#stepNext').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await page.locator('#stepPrev').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await page.locator('#tab-billing').click();
  await expect(page.locator('#stepNext')).toBeHidden();
  await expect(page.locator('#tab-billing')).toHaveClass(/active/);
  expect(await page.evaluate(() => localStorage.getItem('teamsync_production_v1'))).toBe('billing');
  await page.reload();
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await apsBoard(page, { plan: [] });
  await expect(page.locator('#tab-billing')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Billing');
});

test('Production skips missing stages even with shop access and updates on Board changes', async ({ page }) => {
  await setup(page, { bunks: true });
  await expect(page.locator('#area-production')).toBeHidden();
  await apsBoard(page, { columns: [APS_COLUMNS[6], APS_COLUMNS[1]], plan: [] });
  await page.locator('#area-production').click();
  expect(await pictureNames(page)).toEqual(['Sold', 'Billing']);
  await page.locator('#stepNext').click();
  await expect(page.locator('#appNavPage')).toHaveText('Billing');
  await page.locator('#stepPrev').click();
  await expect(page.locator('#appNavPage')).toHaveText('Sold');
  await apsBoard(page, { columns: [APS_COLUMNS[3], APS_COLUMNS[1], APS_COLUMNS[5]], plan: [] });
  expect(await pictureNames(page)).toEqual(['Sold', 'Cut', 'Deliver']);
  await page.locator('#stepNext').click();
  await expect(page.locator('#panel-ctoday')).toHaveClass(/active/);
  await page.locator('#stepNext').click();
  await expect(page.locator('#panel-pdeliver')).toHaveClass(/active/);
  await apsBoard(page, { columns: [{ id: 'active', label: 'Active' }], plan: [] });
  await expect(page.locator('#areaRail')).toBeHidden();
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await expect(page.locator('#tab-checklist')).toBeVisible();
});

test('phone puts Jobs and Job Chat before Scheduling and gives each area its own pill', async ({ page }) => {
  await setup(page, { width: 390, height: 780, bunks: true });
  await apsBoard(page, { plan: [] });
  await page.locator('#brandHomeBtn').click();
  await expect(page.locator('#appNavNotch')).toBeHidden();
  for (const selector of ['#area-sched', '#area-production', '#tab-ptoday', '#area-lumber', '#brandHomeBtn']) {
    const row = page.locator('#areaRail button:visible');
    expect(await row.evaluateAll(bs => bs.map(b => b.id))).toEqual(['tab-jobs', 'tab-jobchat', 'area-sched', 'area-production', 'area-lumber']);
    expect(await row.evaluateAll(bs => {
      const boxes = bs.map(b => b.getBoundingClientRect());
      return boxes.every((b, i) => b.right <= innerWidth && b.top === boxes[0].top && (!i || b.left >= boxes[i - 1].right));
    })).toBe(true);
    await page.locator(selector).click();
    const pill = page.locator('#appNavNotch');
    if (selector === '#area-sched') await expect(pill.locator('button:visible .nav-tab-label')).toHaveText(['My Checklist', 'Calendar', 'Gantt Chart', 'Board', 'Reports']);
    if (selector === '#area-production') {
      expect(await pictureNames(page)).toEqual(stepNames);
      await expect(pill.locator('svg:visible')).toHaveCount(7);
    }
    if (selector === '#tab-ptoday') await expect(page.locator('#stepPages button:visible')).toHaveText(['Panel', 'Built', 'Bunk Organizer']);
    expect(await pill.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
  }
});

for (const device of ['weak phone','save data','weak tablet']) {
  test('home: simple by default on ' + device + ', remembers 3D', async ({page}) => {
    const requests = [];
    page.on('request', r => { if (r.url().includes('/dist/home3d.js')) requests.push(r.url()); });
    if (device === 'weak tablet') {
      await page.addInitScript(() => {
        Object.defineProperty(navigator,'maxTouchPoints',{value:5});
        Object.defineProperty(navigator,'deviceMemory',{value:2});
        const media = window.matchMedia.bind(window);
        window.matchMedia = q => media(q === '(pointer: coarse)' ? 'all' : q);
      });
    }
    await setup(page, {reload:true, width:device === 'weak phone' ? 390 : 1024,
      before:device === 'weak phone' ? () => { Object.defineProperty(navigator,'userAgent',{value:'Android 9 Mobile'}); Object.defineProperty(navigator,'deviceMemory',{value:2}); } :
        device === 'save data' ? () => Object.defineProperty(navigator,'connection',{value:{saveData:true}}) : undefined});
    await apsBoard(page);
    if (device === 'weak phone') {
      await expect(page.locator('#jobList')).toBeVisible();
      await page.locator('#brandHomeBtn').click();
      await expect(page.locator('body')).toHaveAttribute('data-mobile-view', 'home');
    }
    await expect(stations(page).first()).toBeVisible();
    await expect(stations(page)).toHaveCount(7);
    await expect(page.locator('#homeGuideBody canvas')).toHaveCount(0);
    await expect(page.locator('#home3dChoice')).not.toBeChecked();
    expect(requests).toEqual([]);
    await page.evaluate(() => toggleSettingsMenu());
    await page.locator('#home3dChoice').check();
    await expect(stops(page)).toHaveCount(7);
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    await page.reload();
    await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
    await apsBoard(page);
    if (device === 'weak phone') {
      await page.locator('#brandHomeBtn').click();
    }
    await expect(stops(page).first()).toBeVisible();
    await expect(stops(page)).toHaveCount(7);
    await expect(page.locator('#home3dChoice')).toBeChecked();
  });
}

// Karl 2026-12-26: the phone's Home is the computer's, tighter.
for (const [width, height] of [[390, 760], [360, 640], [800, 360]]) {
  test('home: a phone gets the picture, and a step fits on ' + width + ' x ' + height, async ({ page }) => {
    await setup(page, { width, height, before: () => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
      window.teamSyncPicture = { start() {}, stop() {}, change() {} };
    } });
    await apsBoard(page);
    await page.locator('#brandHomeBtn').click();
    await expect(page.locator('.h3d.ready')).toBeVisible();
    await expect(page.locator('#home3dChoice')).toBeChecked();
    await expect(page.locator('.h3d .tell')).toBeHidden();
    const first = await box(page.locator('.h3d .stops'));
    for (const step of [0, 3, 6]) {
      await stops(page).nth(step).click();
      const open = await box(page.locator('.h3d .open'));
      expect(open.b).toBeLessThanOrEqual(height);
      expect(open.h).toBeGreaterThanOrEqual(44);
      expect((await box(page.locator('.h3d .stops'))).y).toBe(first.y);   // the steps stay under the thumb
    }
    expect(first.b).toBeLessThanOrEqual(height);
    expect(await noSideScroll(page)).toBeLessThanOrEqual(1);
    // The rest of a long list can be scrolled to.
    await stops(page).nth(0).click();
    await page.locator('.h3d .rows li').last().scrollIntoViewIfNeeded();
    expect((await box(page.locator('.h3d .rows li').last())).b).toBeLessThanOrEqual(height);
  });
}

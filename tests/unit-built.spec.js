const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// The Built page (src/app/built.ts): the shop taps a panel when it is built and TeamSync adds the
// feet. The server side has its own tests (worker/src/built.test.mjs); here the server is a small
// stand-in that keeps the taps. BUILT_SHOTS=<folder> also saves pictures.
const SHOTS = process.env.BUILT_SHOTS || '';
const HEADERS = { 'Access-Control-Allow-Origin': '*' };
const TODAY = '2026-12-11';

function server() {
  const P = (id, inches, k, d) => ({ id, f: k === 'ext' ? 0 : 1, in: inches, k, d: d || '' });
  const groups = [
    { name: 'Bunk 1', kind: 'ext', panels: [P('3E-1', 144, 'ext', '2026-12-10'), P('3E-2', 144, 'ext', '2026-12-10'), P('3E-3', 168.5, 'ext')] },
    { name: 'Bunk 2', kind: 'int', panels: [P('3I-1', 96, 'int'), P('3I-2', 148, 'int'), P('3I-3', 112.5, 'int')] },
  ];
  const view = () => {
    const all = groups.flatMap((g) => g.panels);
    const ft = (ps) => Math.round(ps.reduce((s, p) => s + p.in, 0) / 12);
    const days = [...new Set(all.filter((p) => p.d).map((p) => p.d))].sort().reverse().map((d) => {
      const ps = all.filter((p) => p.d === d);
      return { date: d, feet: ft(ps), ext: ft(ps.filter((p) => p.k === 'ext')), int: ft(ps.filter((p) => p.k === 'int')) };
    });
    return { job: { projectId: 'p1', jobId: 'j1', name: 'Howard Lake' }, canMark: true, today: TODAY, days, built: ft(all.filter((p) => p.d)), total: ft(all),
      floors: [{ id: 'h|3', label: 'Floor 3', hub: 'h', files: ['ext.ehx', 'int.ehx'], groups, built: ft(all.filter((p) => p.d)), total: ft(all) }] };
  };
  const sets = [];
  return { sets, reply(body) {
    if (body.action === 'today') return { today: TODAY, canMark: true, feet: { today: 0, ext: 0, int: 0, week: 0 }, days: [], now: [], next: [] };
    if (body.action === 'jobs') return { jobs: [{ projectId: 'p1', jobId: 'j1', name: 'Howard Lake', rank: 0, built: 24, total: 68 }], canMark: true };
    if (body.action === 'set') {
      sets.push(body);
      body.panels.forEach(([, label]) => groups.forEach((g) => g.panels.forEach((p) => {
        if (p.id === label) p.d = body.built ? body.day || p.d || TODAY : '';
      })));
    }
    return view();
  } };
}

async function setup(page, srv) {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  await page.route('**/hub/built', (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    route.fulfill({ status: 200, contentType: 'application/json', headers: HEADERS, body: JSON.stringify(srv ? srv.reply(body) : { jobs: [] }) });
  });
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.evaluate(() => { BOARD_COLUMNS[0].label = 'Panel'; renderAll(); });
}

test('built tab: tapping a panel marks it built and the day\'s feet add up; "Whole bunk" does them all', async ({ page }) => {
  const srv = server();
  await setup(page, srv);
  // Built is a page of the Panel step (src/app/areas.ts)
  await page.locator('#area-production').click();
  const tab = page.locator('#tab-built');
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(page.locator('#panel-built')).toHaveClass(/active/);
  await expect(page.locator('.built-bunk')).toHaveCount(2);
  await expect(page.locator('.built-today b')).toHaveText('0 ft');
  await expect(page.locator('.built-chip.on')).toHaveCount(2);            // built yesterday
  await expect(page.locator('.built-bunk-ft').first()).toHaveText('24 of 38 ft');

  await page.locator('.built-chip', { hasText: '3E-3' }).click();
  await expect(page.locator('.built-today b')).toHaveText('14 ft');
  await expect(page.locator('.built-chip.on')).toHaveCount(3);
  expect(srv.sets[0]).toMatchObject({ action: 'set', projectId: 'p1', jobId: 'j1', hub: 'h', panels: [['ext.ehx', '3E-3']], built: true });

  await page.locator('.built-all').nth(1).click();                         // whole bunk 2
  await expect(page.locator('.built-chip.on')).toHaveCount(6);
  await expect(page.locator('.built-today b')).toHaveText('44 ft');
  await expect(page.locator('.built-today small')).toHaveText('built today · 14 ext, 30 int');
  await expect(page.locator('.built-all').nth(1)).toHaveText('Undo bunk');
  await expect(page.locator('.built-days')).toContainText('Job so far 68 of 68 ft');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/built.png' });

  // a wrong tap is undone by tapping again
  await page.locator('.built-chip', { hasText: '3I-2' }).click();
  await expect(page.locator('.built-chip.on')).toHaveCount(5);
  expect(srv.sets[srv.sets.length - 1].built).toBe(false);

});

test('built tab on a phone: the page opens from the top bar and nothing runs off the side', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await setup(page, server());
  await page.locator('#area-production').click();
  await page.locator('#tab-built').click();
  await expect(page.locator('.built-chip').first()).toBeVisible();
  await page.locator('.built-chip', { hasText: '3I-1' }).click();
  await expect(page.locator('.built-today b')).toHaveText('8 ft');
  const wide = await page.evaluate(() => document.getElementById('builtBody').scrollWidth - document.getElementById('builtBody').clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
  if (SHOTS) {
    await page.screenshot({ path: SHOTS + '/built-phone.png' });
    await page.evaluate(() => document.body.classList.add('dark-mode'));
    await page.screenshot({ path: SHOTS + '/built-phone-dark.png' });
  }
});

for (const phone of [false, true]) {
  test('built tab: fill in Saturday, move a panel and undo only Saturday in a mixed bunk' + (phone ? ' on a phone' : ''), async ({ page }) => {
    if (phone) await page.setViewportSize({ width: 400, height: 800 });
    const srv = server();
    await setup(page, srv);
    await page.locator('#area-production').click();
    await page.locator('#tab-built').click();
    const picker = page.locator('#builtDay');
    const total = page.locator('.built-today b');
    const chip = (id) => page.locator('.built-chip', { hasText: id });
    const saturday = '2026-12-05';
    await expect(picker).toHaveValue('');
    await expect(picker.locator('option')).toHaveCount(91);
    await expect(picker.locator('option').last()).toHaveAttribute('value', '2026-09-12');
    await picker.selectOption(saturday);
    await expect(total).toHaveText('0 ft');
    await expect(page.locator('.built-chip.other')).toHaveCount(2);
    await chip('3I-1').click();
    await expect(total).toHaveText('8 ft');
    expect(srv.sets[0]).toMatchObject({ day: saturday, built: true });
    await chip('3E-1').click();
    await expect(total).toHaveText('20 ft');
    expect(srv.sets[1]).toMatchObject({ day: saturday, built: true, panels: [['ext.ehx', '3E-1']] });
    await expect(page.locator('.built-days')).toContainText('Thu, 12/10 12 ft');
    await expect(page.locator('.built-chip.on')).toHaveCount(2);
    await expect(chip('3E-2')).toContainText('Thu, 12/10');
    if (SHOTS && !phone) await page.screenshot({ path: SHOTS + '/built-earlier.png' });
    if (SHOTS && phone) {
      await page.locator('#builtBody').evaluate((el) => { el.scrollTop = 0; });
      await page.screenshot({ path: SHOTS + '/built-earlier-phone.png' });
      await page.evaluate(() => document.body.classList.add('dark-mode'));
      await page.screenshot({ path: SHOTS + '/built-earlier-phone-dark.png' });
    }
    expect(await page.locator('#builtBody').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    const bunk = page.locator('.built-bunk').first().locator('.built-all');
    await bunk.click();
    await expect(total).toHaveText('34 ft');
    expect(srv.sets[2].panels).toEqual([['ext.ehx', '3E-3']]);
    await bunk.click();
    await expect(total).toHaveText('8 ft');
    await expect(chip('3E-2')).toContainText('Thu, 12/10');
    await chip('3I-1').click();
    await expect(total).toHaveText('0 ft');
    expect(srv.sets[4]).toMatchObject({ day: saturday, built: false });
    await page.locator('#builtToday').click();
    await expect(picker).toHaveValue('');
    await chip('3E-2').click();
    await expect(page.locator('.built-days')).toContainText('Job so far 0 of 68 ft');
    expect(srv.sets[5]).not.toHaveProperty('day');
    await picker.selectOption(saturday);
    await page.locator('#area-sched').click();
    await page.locator('#area-production').click();
    await page.locator('#tab-built').click();
    await expect(picker).toHaveValue('');
  });
}

test('built tab: stays hidden when no job has panels', async ({ page }) => {
  await setup(page, null);
  await expect(page.locator('#panel-home')).toHaveClass(/active/);
  await page.locator('#area-production').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#tab-built')).toBeHidden();
});

const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// The Bunk Organizer tab (src/app/bunk-organizer.ts): hidden until the server gives a link; the page
// then shows the program in a frame. The server side has its own tests (worker/src/bunk-organizer.test.mjs).

const HEADERS = { 'Access-Control-Allow-Origin': '*' };
const BO_URL = 'https://aps-planner-staging.production-db3.workers.dev/bo/s/abc.def/';   // the TeamSync server (the page only frames it)

async function setup(page, role, openReply) {
  await seedSession(page, { role });
  await mockRoomWebSocket(page);
  await page.addInitScript(() => localStorage.setItem('gantt_tutorial_state_v1_testadmin', JSON.stringify({ neverShow: true })));
  const asked = [];
  await page.route('**/bo/open', (route) => {
    asked.push(JSON.parse(route.request().postData() || '{}'));
    route.fulfill(Object.assign({ contentType: 'application/json', headers: HEADERS }, openReply));
  });
  await page.route(BO_URL + '**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>bo</title><h1 id="bo">Bunk Organizer here</h1>' }));
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.evaluate(() => { BOARD_COLUMNS[0].label = 'Panel'; renderAll(); });
  return asked;
}

test('bunks tab: shown when the server gives a link; the page shows the program in a frame', async ({ page }) => {
  const asked = await setup(page, 'admin', { status: 200, body: JSON.stringify({ url: BO_URL }) });
  // the Bunk Organizer is the Panel step's page (src/app/areas.ts)
  const tab = page.locator('#tab-bunks');
  await expect(page.locator('#area-production')).toBeVisible();
  expect(asked[0].token).toBeTruthy();
  await page.locator('#area-production').click();
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(page.locator('#panel-bunks')).toHaveClass(/active/);
  await expect(page.locator('#appNavPage')).toHaveText('Panel');
  const frame = page.locator('#bunksBody iframe.bunks-frame');
  await expect(frame).toHaveAttribute('src', BO_URL);
  await expect(page.frameLocator('#bunksBody iframe').locator('#bo')).toHaveText('Bunk Organizer here');
  const box = await frame.boundingBox();
  expect(box.height).toBeGreaterThan(400);
  await page.screenshot({ path: 'test-results/bunks-tab.png' });
  // The top bar still fits: nothing in it overlaps (laptop width).
  await page.setViewportSize({ width: 1280, height: 800 });
  const r1 = await page.locator('#tab-bunks').boundingBox();
  const right = await page.locator('.app-nav-right').boundingBox();
  expect(r1.x + r1.width).toBeLessThanOrEqual(right.x);
  // Another page and back: the same frame stays (the program keeps its place).
  await page.locator('#area-sched').click();
  await expect(page.locator('#panel-checklist')).toHaveClass(/active/);
  await page.locator('#area-production').click();
  await expect(page.locator('#panel-bunks')).toHaveClass(/active/);
  await expect(page.locator('#bunksBody iframe')).toHaveCount(1);
});

test('bunks tab: stays hidden when the Bunk Organizer is off, and viewers never ask', async ({ page }) => {
  const asked = await setup(page, 'admin', { status: 503, body: JSON.stringify({ error: 'off', off: true }) });
  await expect.poll(() => asked.length).toBe(1);
  expect(asked.length).toBe(1);
  await page.locator('#area-production').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#tab-bunks')).toBeHidden();
});

test('bunks tab: a viewer does not get it', async ({ page }) => {
  const asked = await setup(page, 'viewer', { status: 200, body: JSON.stringify({ url: BO_URL }) });
  await page.waitForTimeout(300);
  expect(asked.length).toBe(0);
  await page.locator('#area-production').click();
  await expect(page.locator('#panel-ptoday')).toHaveClass(/active/);
  await expect(page.locator('#tab-bunks')).toBeHidden();
});

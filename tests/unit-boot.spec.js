const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// Boot glue (src/app/boot.ts) — init()/boot(), mergeTombstones(), and the
// global Escape-key/click-outside handlers. No other test exercises these
// directly; everything else just relies on boot() having already run.

test('mergeTombstones: keeps entries from both sides, and drops any older than the TTL', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const result = await page.evaluate(() => {
    const now = Date.now();
    const eightDaysAgo = now - 8 * 24 * 60 * 60 * 1000; // older than the 7-day TTL
    const a = { 'from-a-fresh': now, 'from-a-stale': eightDaysAgo };
    const b = { 'from-b-fresh': now };
    return mergeTombstones(a, b);
  });

  expect(Object.keys(result).sort()).toEqual(['from-a-fresh', 'from-b-fresh']);
});

test('mergeTombstones: tolerates an undefined first argument (a project with no tombstones yet)', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const result = await page.evaluate(() => mergeTombstones(undefined, { 'new-id': Date.now() }));
  expect(Object.keys(result)).toEqual(['new-id']);
});

const openJob = async (page) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.evaluate(() => editJob(jobs[0].id));
  await expect(page.locator('#formArea')).toHaveClass(/open/);
};

test('Escape closes only the top layer: the settings menu first, then the job drawer', async ({ page }) => {
  await openJob(page);
  await page.evaluate(() => toggleSettingsMenu());
  await expect(page.locator('#settingsDropdown')).toHaveClass(/show/);

  await page.keyboard.press('Escape');
  await expect(page.locator('#settingsDropdown')).not.toHaveClass(/show/);
  await expect(page.locator('#formArea')).toHaveClass(/open/);

  await page.keyboard.press('Escape');
  await expect(page.locator('#formArea')).not.toHaveClass(/open/);
});

test('Escape closes only the top layer: member list, then the dialog on top, then the one under it, then the drawer', async ({ page }) => {
  await openJob(page);
  await page.evaluate(() => { openEditCard(boardCards[0].id); openManageFields(); });
  // A member list open inside the dialog on top.
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.className = 'ms-dropdown open';
    document.getElementById('manageFieldsBody').appendChild(d);
  });
  const state = () => page.evaluate(() => ({
    list: !!document.querySelector('.ms-dropdown.open'),
    fields: document.getElementById('manageFieldsModal').classList.contains('show'),
    card: document.getElementById('cardModal').classList.contains('show'),
    drawer: document.getElementById('formArea').classList.contains('open'),
  }));
  expect(await state()).toEqual({ list: true, fields: true, card: true, drawer: true });
  await page.keyboard.press('Escape');
  expect(await state()).toEqual({ list: false, fields: true, card: true, drawer: true });
  await page.keyboard.press('Escape');
  expect(await state()).toEqual({ list: false, fields: false, card: true, drawer: true });
  await page.keyboard.press('Escape');
  expect(await state()).toEqual({ list: false, fields: false, card: false, drawer: true });
  await page.keyboard.press('Escape');
  expect(await state()).toEqual({ list: false, fields: false, card: false, drawer: false });
});

test('Escape with Notifications open over the job drawer closes only Notifications', async ({ page }) => {
  await openJob(page);
  await page.evaluate(() => { document.getElementById('notifyPanel').hidden = false; });
  await page.keyboard.press('Escape');
  await expect(page.locator('#notifyPanel')).toBeHidden();
  await expect(page.locator('#formArea')).toHaveClass(/open/);
});

test('a backdrop click closes only the top dialog, and only when the press began on the backdrop', async ({ page }) => {
  await openJob(page);
  await page.evaluate(() => { openEditCard(boardCards[0].id); openManageFields(); });
  await page.mouse.click(5, 5);
  await expect(page.locator('#manageFieldsModal')).not.toHaveClass(/show/);
  await expect(page.locator('#cardModal')).toHaveClass(/show/);

  // Selecting text in a box and letting go beside the dialog.
  const box = await page.locator('#c_title').boundingBox();
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(page.locator('#cardModal')).toHaveClass(/show/);

  await page.mouse.click(5, 5);
  await expect(page.locator('#cardModal')).not.toHaveClass(/show/);
  await expect(page.locator('#formArea')).toHaveClass(/open/);
});

test('click-outside: clicking outside the open job drawer closes it, but the click that opened it does not', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  const jobId = await page.evaluate(() => jobs[0].id);
  // Open via a real click on the job's own list card (not editJob() directly)
  // so the mousedown snapshot this test is actually exercising happens
  // through the real event sequence, matching how a user would trigger it.
  await page.evaluate(() => toggleJobRail());
  await page.locator('#jobList .job-card').first().click();
  await expect(page.locator('#formArea')).toHaveClass(/open/);

  // A click on a genuinely unrelated part of the page (outside the drawer,
  // outside the job rail — which sits at the left edge, hence the
  // far-right position here — and outside any modal) closes it.
  await page.locator('body').click({ position: { x: 1150, y: 10 } });
  await expect(page.locator('#formArea')).not.toHaveClass(/open/);
});

test('click-outside: clicking a DIFFERENT job\'s card while the drawer is already open switches jobs instead of closing the drawer', async ({ page }) => {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);

  await page.evaluate(() => toggleJobRail());
  const cards = page.locator('#jobList .job-card');
  await cards.nth(0).click();
  const firstJobId = await page.evaluate(() => editingJobId);
  await expect(page.locator('#formArea')).toHaveClass(/open/);

  await cards.nth(1).click();
  const secondJobId = await page.evaluate(() => editingJobId);

  expect(secondJobId).not.toBe(firstJobId);
  await expect(page.locator('#formArea')).toHaveClass(/open/);
});

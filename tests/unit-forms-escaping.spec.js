const { test, expect } = require('@playwright/test');
const { APP_URL, seedSession, mockRoomWebSocket } = require('./helpers');

// Text people type (names, P.O. numbers, dropdown choices) must reach the
// screen as text, whatever characters are in it.

async function open(page) {
  await seedSession(page, { role: 'admin' });
  await mockRoomWebSocket(page);
  await page.goto(APP_URL);
  await expect(page.locator('#freshLoadOverlay')).not.toHaveClass(/show/);
  await page.waitForFunction(() => jobs.length > 0);
}

test('escapeHtml: escapes both quote characters, once', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => escapeHtml('<b>"6\' & 8"</b>'))).toBe('&lt;b&gt;&quot;6&#39; &amp; 8&quot;&lt;/b&gt;');
  expect(await page.evaluate(() => [escapeHtml(''), escapeHtml(null), escapeHtml(undefined)])).toEqual(['', '', '']);
});

test('a custom field with quotes in it shows whole in the job form and the card window', async ({ page }) => {
  await open(page);
  const po = '12" wall & 8\' "tall"';
  await page.evaluate((v) => {
    const card = getPrimaryPhaseCard(jobs[0]);
    card.customFields = { poNumber: v };
    editJob(jobs[0].id);
  }, po);
  await expect(page.locator('#jmCustomFieldsGrid [data-field="poNumber"]')).toHaveValue(po);
  await page.evaluate(() => { cancelEdit(); openEditCard(getPrimaryPhaseCard(jobs[0]).id); });
  await expect(page.locator('#customFieldsGrid [data-field="poNumber"]')).toHaveValue(po);
});

test('showToast: a message with HTML in it is shown as text', async ({ page }) => {
  await open(page);
  const msg = 'Switched to "<img src=x onerror="window.__ran=1"> & Sons"';
  await page.evaluate((m) => showToast(m, 'success'), msg);
  const toast = page.locator('#toastContainer .toast').last();
  await expect(toast).toContainText(msg);
  await expect(toast.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__ran)).toBeUndefined();
});

test('Manage Fields: a choice with quotes in it can be removed', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { fieldOptions.jobType = ['6" wall', "Karl's \\ pick", 'Plain']; openManageFields(); });
  for (const name of ['6" wall', "Karl's \\ pick"]) {
    await page.locator('.manage-field-chip', { hasText: name }).locator('button').click();
  }
  expect(await page.evaluate(() => fieldOptions.jobType)).toEqual(['Plain']);
});

test('--text-secondary is defined in light and dark', async ({ page }) => {
  await open(page);
  const read = () => page.evaluate(() => {
    const s = getComputedStyle(document.body);
    return [s.getPropertyValue('--text-secondary').trim(), s.getPropertyValue('--text-light').trim()];
  });
  const [light, lightRef] = await read();
  expect(light).not.toBe('');
  expect(light).toBe(lightRef);
  await page.evaluate(() => document.body.classList.add('dark-mode'));
  const [dark, darkRef] = await read();
  expect(dark).toBe(darkRef);
  expect(dark).not.toBe(light);
});
